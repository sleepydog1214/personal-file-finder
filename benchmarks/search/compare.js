// One fresh process per runner and size. Synthetic OneDrive; no cloud clients.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {openCatalog} from './catalog.js';
import {delta, sourceKey} from './providers.js';
import {connect, claim, commitPage, find, annotate} from './sync.js';
import {batchSize} from './incremental.js';

const [, , runner, size] = process.argv;
const count = Number(size);
const round = n => Math.round(n * 10) / 10;
const elapsed = start => round(performance.now() - start);

async function measure() {
  const db = await openCatalog();
  try {
    const id = {provider: 'onedrive', account: 'synthetic', drive: 'primary'};
    const handle = await connect(db, id, {runner, exclusions: ['/hidden']});
    const other = await connect(db, {...id, drive: 'other'}, {runner});
    const source = sourceKey(handle);
    let token = 0, peak = 0;
    function sample() {
      peak = Math.max(peak, process.memoryUsage().heapUsed);
    }
    async function send(value, more = false, target = handle) {
      const page = {value, [more ? '@odata.nextLink' : '@odata.deltaLink']:
        delta + (more ? '?$skiptoken=' : '?$deltatoken=') + (++token)};
      const result = await commitPage(db, await claim(db, target), page);
      sample();
      return result.changed;
    }
    const root = {id: 'root', root: {}, folder: {}};
    const folder = (id, name) => ({id, name, folder: {}, parentReference: {id: 'root'}});
    const file = (i, name = 'scan-' + i + '.jpg', cTag = 'one') => ({
      id: 'f' + i, name, file: {}, parentReference: {id: 'g' + (i % 100)}, cTag});
    const dirs = Array.from({length: 100}, (_, i) => folder('g' + i, i === 99 ? 'hidden' : 'box-' + i));
    await send([root, dirs[0], file(0, 'orchid.jpg')], false, other);
    const label = {comment: 'Orchid', tags: ['flowers'], kind: 'photo'};
    async function labelFirst(target) {
      const {rows: [first]} = await db.query(
        "SELECT revision FROM files WHERE source=$1 AND remote_id='f0'", [sourceKey(target)]);
      assert.ok(await annotate(db, target, 'f0', first.revision, label));
    }
    await labelFirst(other);
    global.gc();
    const base = process.memoryUsage().heapUsed;
    const start = performance.now();
    for (let offset = 0; offset < count; offset += batchSize) {
      const length = Math.min(batchSize, count - offset);
      await send(Array.from({length}, (_, j) => file(offset + j)), true);
    }
    assert.equal(await send([root, ...dirs]), count * 0.99);
    const ingest = elapsed(start);
    await db.exec('ANALYZE');
    await labelFirst(handle);
    const edits = Array.from({length: 25}, (_, j) => file(1 + j * 101, 'edit-' + j, 'two'));
    const timed = async (items, expected) => {
      const t = performance.now();
      assert.equal(await send(items), expected);
      return elapsed(t);
    };
    const deltaMs = await timed(edits, 25);
    const replayMs = await timed(edits, 0);
    const moveMs = await timed([folder('g0', 'renamed')], 0);
    const warm = [];
    for (let i = 0; i < 31; i++) {
      const t = performance.now();
      const {rows} = await find(db, [handle], 'flowers', 'hybrid');
      if (i) warm.push(elapsed(t));
      assert.deepEqual(rows.map(r => r.path), ['/renamed/scan-0.jpg']);
      sample();
    }
    warm.sort((a,b) => a-b);
    // Compare logical state, not sequence allocation or per-process grants.
    const {rows: [summary]} = await db.query(`SELECT count(f.remote_id)::int AS admitted,
      sum(hashtextextended(jsonb_build_array(n.entry, f.name, f.metadata, f.terms, f.description, f.embedding)::text,0)::numeric)::text AS fingerprint
      FROM nodes n LEFT JOIN files f USING(source,remote_id) WHERE n.source=$1`, [source]);
    assert.equal(summary.admitted, count * 0.99);
    return {runner, count, ingestMs: ingest, filesPerSecond: Math.round(count*1000/ingest),
      deltaMs, replayMs, moveMs, warmP95Ms:warm[28], heapGrowthMiB:round((peak-base)/1048576),
      rssMiB:round(process.resourceUsage().maxRSS/1024), ...summary};
  } finally {
    await db.close();
  }
}

if (runner) {
  assert.ok(['oracle','incremental'].includes(runner) && [10000,100000].includes(count));
  console.log(JSON.stringify(await measure()));
} else {
  for (const n of [10000, 100000]) {
    const results = ['oracle','incremental'].map(mode => {
      const result = spawnSync(process.execPath, ['--expose-gc', fileURLToPath(import.meta.url), mode, String(n)],
        {encoding:'utf8', stdio:['ignore','pipe','inherit']});
      assert.equal(result.status, 0, mode + ' failed: ' + (result.signal ?? result.error ?? result.status));
      console.log(result.stdout.trim());
      return JSON.parse(result.stdout);
    });
    assert.equal(results[0].fingerprint, results[1].fingerprint);
  }
}
