import {test as run} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {openCatalog, search} from './catalog.js';
import {delta, sourceKey} from './providers.js';
import {connect as register, disconnect, claim, reset, defer, commitPage, find, annotate} from './sync.js';

// Run the same behavioral contract against both reconcilers.
function test(name, body) {
  for (const runner of ['oracle', 'incremental']) {
    run(runner + ': ' + name, t => body(t, (db, identity) => register(db, identity, {runner}), runner));
  }
}

const drop = {provider: 'dropbox', account: 'alpha', drive: 'space'};
const graph = {provider: 'onedrive', account: 'alpha', drive: 'drive'};
const dbx = (cursor, entries = [], has_more = false) => ({cursor, entries, has_more});
const folder = (id, path_lower) => ({'.tag': 'folder', id, path_lower, name: path_lower.split('/').pop()});
const file = (id, path, rev = 'r1') => ({...folder(id, path), '.tag': 'file', rev});
const del = path_lower => ({'.tag': 'deleted', path_lower});
const link = (token, more = false) => delta + (more ? '?$skiptoken=' : '?$deltatoken=') + token;
const ms = (token, value = [], more = false) =>
  ({value, [more ? '@odata.nextLink' : '@odata.deltaLink']: link(token, more)});
const root = {id: 'root', root: {}, folder: {}};
const child = (id, name, parent = 'root', cTag = 'c1') =>
  ({id, name, parentReference: {id: parent, driveId: graph.drive}, file: {}, cTag});
const dir = (id, name, parent = 'root') => ({id, name, parentReference: {id: parent}, folder: {}});
const removed = id => ({id, deleted: {}});
const evidence = {comment: 'Pears on the counter', tags: ['fruit'], kind: 'photo'};

async function fixture(t) {
  const db = await openCatalog();
  t.after(() => db.close());
  return db;
}

async function send(db, handle, page) {
  return commitPage(db, await claim(db, handle), page);
}

async function indexed(db, handle) {
  const {rows} = await db.query(`SELECT remote_id, name, revision, embedding, description
    FROM files WHERE source=$1 ORDER BY remote_id`, [sourceKey(handle)]);
  return rows;
}

async function names(db, handle, term, mode = 'hybrid') {
  return (await find(db, [handle], term, mode)).rows.map(r => r.name).sort();
}

test('Dropbox: keep terminal cursors, apply path events in order and respect folder boundaries', async (t, connect) => {
  const db = await fixture(t);
  const d = await connect(db, drop);
  const initial = await claim(db, d);
  assert.equal(initial.cursor, null);
  const page = dbx('z', [folder('u', '/album'), file('1', '/album/old.jpg'),
    file('2', '/album/nested/vanish.jpg'), file('3', '/albumx/survivor.jpg')], true);
  await commitPage(db, initial, page);
  assert.equal((await find(db, [d], 'old')).coverage[0].phase, 'paging');
  assert.equal((await indexed(db, d)).length, 0);
  const end = await claim(db, d);
  assert.equal(end.cursor, 'z');
  assert.equal((await commitPage(db, end, dbx('a'))).changed, 3);
  const [first] = await indexed(db, d);
  assert.equal(await annotate(db, d, '1', first.revision, evidence), true);
  const move = await claim(db, d);
  assert.equal(move.cursor, 'a');
  await commitPage(db, move, dbx('m', [file('1', '/saved/new.jpg'), del('/album')], true));
  for (const mode of ['metadata', 'described', 'hybrid']) {
    assert.deepEqual(await names(db, d, 'old', mode), []);
    assert.deepEqual(await names(db, d, 'fruit', mode), []);
  }
  const result = await send(db, d, dbx('done', [del('/album/old.jpg')]));
  assert.equal(result.changed, 0);
  assert.deepEqual(await names(db, d, 'fruit'), ['new.jpg']);
  assert.deepEqual(await names(db, d, 'saved'), ['new.jpg']);
  assert.deepEqual(await names(db, d, 'vanish'), []);
  assert.deepEqual(await names(db, d, 'survivor'), ['survivor.jpg']);
  assert.equal((await indexed(db, d))[0].revision, first.revision);
  assert.equal((await send(db, d, dbx('done'))).changed, 0);
  await send(db, d, dbx('replace', [folder('x', '/saved'), file('9', '/saved/new.jpg')]));
  await send(db, d, dbx('replace2', [file('8', '/saved')]));
  assert.deepEqual((await indexed(db, d)).map(r => r.remote_id), ['3', '8']);
});

test('OneDrive: late parent, folder rename, repeated IDs and move out of deleted subtree', async (t, connect) => {
  const db = await fixture(t);
  const g = await connect(db, graph);
  await send(db, g, ms('b', [child('x', 'bird.jpg', 'sub'), child('y', 'gone.jpg', 'sub')], true));
  const ticket = await claim(db, g);
  assert.equal(ticket.cursor, link('b', true));
  await commitPage(db, ticket, ms('a', [dir('sub', 'small', 'p'), dir('p', 'april'), root]));
  assert.deepEqual(await names(db, g, 'april'), ['bird.jpg', 'gone.jpg']);
  const next = await claim(db, g);
  assert.equal(next.cursor, link('a'));
  const rename = await commitPage(db, next, ms('w', [dir('p', 'june')]));
  assert.equal(rename.changed, 0);
  assert.deepEqual(await names(db, g, 'april'), []);
  assert.deepEqual(await names(db, g, 'june'), ['bird.jpg', 'gone.jpg']);
  await send(db, g, ms('z', [removed('p'), removed('x')], true));
  assert.equal((await indexed(db, g)).length, 2); // no premature subtree sweep
  assert.deepEqual(await names(db, g, 'june'), []);
  await send(db, g, ms('f', [child('x', 'interim.jpg'), child('x', 'moved.jpg'), removed('p')]));
  assert.deepEqual((await indexed(db, g)).map(r => r.name), ['moved.jpg']);
  assert.deepEqual(await names(db, g, 'june'), []);
  assert.deepEqual(await names(db, g, 'moved'), ['moved.jpg']);
  await send(db, g, ms('g', [child('x', 'moved.jpg'), removed('x')]));
  assert.deepEqual(await indexed(db, g), []);
});

test('new content removes old evidence; late work cannot revive it after edit or delete', async (t, connect) => {
  const db = await fixture(t);
  const g = await connect(db, graph);
  const item = child('x', 'scan.pdf');
  await send(db, g, ms('first', [root, item]));
  const [first] = await indexed(db, g);
  assert.ok(await annotate(db, g, 'x', first.revision, evidence));
  assert.equal((await names(db, g, 'fruit')).length, 1);
  const edited = {...item, cTag: 'c0'};
  assert.equal((await send(db, g, ms('second', [edited, edited]))).changed, 1);
  const [current] = await indexed(db, g);
  assert.equal(current.embedding, null);
  assert.equal(current.description, null);
  assert.deepEqual(await names(db, g, 'pears', 'described'), []);
  assert.deepEqual(await names(db, g, 'fruit'), []);
  assert.equal(await annotate(db, g, 'x', first.revision, evidence), false);
  await send(db, g, ms('third', [removed('x')]));
  await send(db, g, ms('fourth', [edited]));
  assert.equal(await annotate(db, g, 'x', current.revision, evidence), false);
  assert.deepEqual(await names(db, g, 'fruit'), []);
});

test('resume committed cursor after restart; a failed final transaction cannot skip a deletion', async (t, connect, runner) => {
  await mkdir('../../scratch', {recursive: true});
  const dir = await mkdtemp('../../scratch/inventory-');
  let db = await openCatalog(dir);
  t.after(async () => {
    await db.close();
    await rm(dir, {recursive: true, force: true});
  });
  const d = await connect(db, drop);
  await send(db, d, dbx('start', [file('x', '/old.jpg')]));
  const ticket = await claim(db, d);
  const page = dbx('opaque-7', [del('/old.jpg')], true);
  await commitPage(db, ticket, page);
  await db.close();
  db = await openCatalog(dir);
  await assert.rejects(commitPage(db, ticket, page), /stale page/);
  assert.deepEqual(await names(db, d, 'old'), []);
  const resumed = await claim(db, d);
  assert.equal(resumed.cursor, 'opaque-7');
  const last = dbx('opaque-1', [file('y', '/fresh.jpg')]);
  // Crash at checkpoint update, after reconciliation wrote files AND cleared pending.
  await db.exec(`ALTER TABLE inventories ADD CONSTRAINT stop_before_commit
    CHECK (cursor_value IS DISTINCT FROM 'opaque-1')`);
  await assert.rejects(commitPage(db, resumed, last), /stop_before_commit/);
  assert.deepEqual((await indexed(db, d)).map(r => r.name), ['old.jpg']);
  const staged = runner === 'oracle' ? 'pending' : 'working WHERE dirty';
  assert.equal((await db.query('SELECT * FROM ' + staged)).rows.length, 1);
  assert.deepEqual(await names(db, d, 'old'), []);
  await db.exec('ALTER TABLE inventories DROP CONSTRAINT stop_before_commit');
  assert.equal((await commitPage(db, resumed, last)).changed, 1);
  assert.deepEqual((await indexed(db, d)).map(r => r.name), ['fresh.jpg']);
  await assert.rejects(commitPage(db, resumed, last), /stale page/);
  const after = await claim(db, d);
  assert.equal(after.cursor, 'opaque-1');
  assert.equal((await commitPage(db, after, dbx('opaque-0', last.entries))).changed, 0);
});

test('reset during paging discards staged changes and hides old results until the rebuild is complete', async (t, connect) => {
  const db = await fixture(t);
  for (const [identity, page, item] of [
    [drop, dbx, id => file(id, '/' + id + '.jpg')],
    [graph, (token, entries, more) => ms(token, [root, ...entries], more), id => child(id, id + '.jpg')],
  ]) {
    const handle = await connect(db, identity);
    await send(db, handle, page('initial', [item('kept'), item('gone')]));
    await send(db, handle, page('paging', [item('abandoned')], true));
    const expired = await claim(db, handle);
    await reset(db, expired);
    const coverage = (await find(db, [handle], 'gone')).coverage;
    assert.equal(coverage[0].phase, 'reset');
    assert.deepEqual(await names(db, handle, 'gone'), []);
    const restart = await claim(db, handle);
    assert.equal(restart.cursor, null);
    assert.notEqual(restart.epoch, expired.epoch);
    await assert.rejects(commitPage(db, expired, page('late', [])), /stale page/);
    await commitPage(db, restart, page('rescan', [item('kept')], true));
    assert.equal((await indexed(db, handle)).length, 2);
    assert.deepEqual(await names(db, handle, 'kept'), []);
    assert.equal((await send(db, handle, page('final', []))).changed, 0);
    assert.deepEqual((await indexed(db, handle)).map(r => r.name), ['kept.jpg']);
    assert.deepEqual(await names(db, handle, 'kept'), ['kept.jpg']);
  }
});

test('two accounts, a second namespace and an independent provider; grant purge fences stale requests', async (t, connect) => {
  const db = await fixture(t);
  const d = await connect(db, drop);
  const other = await connect(db, {...drop, account: 'beta'});
  const ns = await connect(db, {...drop, drive: 'other'});
  const g = await connect(db, graph);
  const same = file('x', '/star.jpg');
  await send(db, d, dbx('d', [same]));
  await send(db, other, dbx('d', [same]));
  await send(db, ns, dbx('d', [same]));
  await send(db, g, ms('g', [root, child('x', 'star.jpg')]));
  assert.equal((await find(db, [d, g], 'star')).rows.length, 2);
  assert.deepEqual(await search(db, 'star', 'metadata'), []); // S0 cannot see S1
  assert.deepEqual(await names(db, {...d, grant: other.grant}, 'star'), []);
  const [old] = await indexed(db, d);
  assert.ok(await annotate(db, d, 'x', old.revision, evidence));
  await send(db, d, dbx('more', [del('/star.jpg')], true));
  const unfinished = await find(db, [d, g], 'star');
  assert.deepEqual(unfinished.coverage, [
    {provider: 'dropbox', phase: 'paging'}, {provider: 'onedrive', phase: 'complete'}]);
  assert.deepEqual(unfinished.rows.map(r => [r.provider, r.sourceIndex]), [['onedrive', 1]]);
  assert.equal(unfinished.rows[0].path, '/star.jpg');
  assert.ok(!JSON.stringify(unfinished).includes(d.account));
  const late = await claim(db, d);
  await disconnect(db, d);
  for (const table of ['files', 'pending', 'working', 'seen_pages', 'nodes', 'inventories', 'checkpoints']) {
    assert.equal((await db.query('SELECT 1 FROM ' + table + ' WHERE source=$1', [sourceKey(d)])).rows.length, 0);
  }
  const renewed = await connect(db, drop);
  await send(db, renewed, dbx('again', [same]));
  await assert.rejects(commitPage(db, late, dbx('end')), /stale page/);
  await assert.rejects(claim(db, d), /unavailable/);
  await disconnect(db, d);
  assert.equal(await annotate(db, d, 'x', old.revision, evidence), false);
  assert.equal((await find(db, [d], 'star')).coverage[0].phase, 'disconnected');
  assert.deepEqual(await names(db, d, 'star'), []);
  assert.equal((await find(db, [other, ns, g, renewed], 'star')).rows.length, 4);
});

test('leases, retry delay and duplicate tickets never advance a different checkpoint', async (t, connect) => {
  const db = await fixture(t);
  const d = await connect(db, drop);
  const ticket = await claim(db, d, 0);
  await assert.rejects(claim(db, d, 29_999), /unavailable/);
  const newer = await claim(db, d, 30_000);
  const page = dbx('first', [file('x', '/image.jpg')]);
  await assert.rejects(commitPage(db, ticket, page, 30_001), /stale page/);
  await assert.rejects(reset(db, ticket, 30_001), /stale page/);
  await commitPage(db, newer, page, 30_001);
  const limited = await claim(db, d, 30_002);
  await defer(db, limited, 7000, 30_002);
  assert.equal((await find(db, [d], 'image')).coverage[0].phase, 'interrupted');
  assert.deepEqual(await names(db, d, 'image'), []);
  await assert.rejects(claim(db, d, 37_001), /unavailable/);
  const retry = await claim(db, d, 37_002);
  assert.equal(retry.cursor, 'first');
  await assert.rejects(commitPage(db, limited, dbx('bad'), 37_003), /stale page/);
  await commitPage(db, retry, dbx('second'), 37_004);
  assert.deepEqual(await names(db, d, 'image'), ['image.jpg']);
  const again = await claim(db, d, 37_005);
  assert.equal(again.cursor, 'second');
  await assert.rejects(commitPage(db, again, dbx('late'), 67_005), /stale page/);
});

test('reject malformed continuations and incomplete trees without advancing the page', async (t, connect) => {
  const db = await fixture(t);
  const g = await connect(db, graph);
  const ticket = await claim(db, g);
  const badLink = value => ({value: [], '@odata.nextLink': value});
  for (const page of [
    {value: []}, {...ms('end'), '@odata.nextLink': link('other', true)},
    badLink('https://elsewhere.invalid/?$skiptoken=x'),
    badLink(delta + 'x?$skiptoken=x'), badLink(link('x')), badLink(link('x', true) + '#frag'),
    ms('end', [root, {...child('a', 'data'), parentReference: {id: 'root', driveId: 'wrong'}}]),
    ms('end', [root, child('x', '../bad')]),
  ]) await assert.rejects(commitPage(db, ticket, page), /invalid synthetic page/);
  await assert.rejects(commitPage(db, ticket, ms('a', [child('x', 'orphan', 'missing')])), /unresolved/);
  await assert.rejects(commitPage(db, ticket, ms('a', [dir('1', 'a', '2'), dir('2', 'b', '1')])), /cycle/);
  await commitPage(db, ticket, ms('a', [root], true));
  await send(db, g, ms('b', [], true));
  const last = await claim(db, g);
  await assert.rejects(commitPage(db, last, ms('a', [], true)), /non-advancing/);
  await commitPage(db, last, ms('end'));
  assert.equal((await find(db, [g], 'orphan')).coverage[0].phase, 'complete');
  assert.deepEqual(await indexed(db, g), []);
  const d = await connect(db, drop);
  const first = await claim(db, d);
  for (const page of [dbx(''), dbx('x', [del('/..')]), dbx('x', [file('id', '/a//b')]),
    {entries: [], cursor: 'x'}, dbx('x', [{'.tag': 'unexpected'}])]) {
    await assert.rejects(commitPage(db, first, page), /invalid synthetic page/);
  }
  await commitPage(db, first, dbx('next', [], true));
  const second = await claim(db, d);
  await assert.rejects(commitPage(db, second, dbx('next', [], true)), /non-advancing/);
  await commitPage(db, second, dbx('done'));
});

test('rename changes search text, reusing a path with a different ID never inherits annotations', async (t, connect) => {
  const db = await fixture(t);
  const d = await connect(db, drop);
  await send(db, d, dbx('a', [file('1', '/north.jpg')]));
  const [first] = await indexed(db, d);
  await annotate(db, d, '1', first.revision, evidence);
  const renamed = file('1', '/south.jpg');
  assert.equal((await send(db, d, dbx('b', [del('/north.jpg'), renamed]))).changed, 0);
  assert.deepEqual(await names(db, d, 'north'), []);
  assert.deepEqual(await names(db, d, 'fruit'), ['south.jpg']);
  const replacement = file('2', '/south.jpg');
  assert.equal((await send(db, d, dbx('c', [replacement]))).changed, 1);
  assert.equal(await annotate(db, d, '1', first.revision, evidence), false);
  assert.deepEqual(await names(db, d, 'fruit'), []);
  assert.equal((await indexed(db, d))[0].description, null);
  assert.equal((await send(db, d, dbx('d', [file('2', '/south.jpg', 'r0')]))).changed, 1);
});

test('Dropbox folder-only move updates descendants without touching a similarly named sibling', async (t, connect) => {
  const db = await fixture(t);
  const d = await connect(db, drop);
  await send(db, d, dbx('a', [folder('u', '/spring'), file('1', '/spring/sub/tree.jpg'),
    file('2', '/springtime/bridge.jpg'), file('3', '/temporary/notebook.txt')]));
  const [first] = await indexed(db, d);
  await annotate(db, d, '1', first.revision, evidence);
  const moved = await send(db, d, dbx('b', [folder('u', '/autumn'), del('/spring'), del('/temporary')]));
  assert.equal(moved.changed, 0);
  assert.deepEqual(await names(db, d, 'spring'), []);
  assert.deepEqual(await names(db, d, 'autumn'), ['tree.jpg']);
  assert.deepEqual(await names(db, d, 'fruit'), ['tree.jpg']);
  assert.deepEqual(await names(db, d, 'bridge'), ['bridge.jpg']);
  assert.deepEqual(await names(db, d, 'notebook'), []);
  assert.equal((await indexed(db, d))[0].revision, first.revision);
});

test('source filters precede both top-100 cutoffs, not just the final display limit', async (t, connect) => {
  const db = await fixture(t);
  const first = await connect(db, drop);
  const allowed = await connect(db, graph);
  const many = Array.from({length: 120}, (_, i) => file(String(i), '/' + i + '/fruit.jpg'));
  await send(db, first, dbx('full', many));
  await send(db, allowed, ms('done', [root, child('y', 'fruit.jpg')]));
  // Give all the distractors stronger matching features than the allowed item.
  await db.query(`UPDATE files SET embedding='[1,0,0,0,0,0,0,0]',
      terms=to_tsvector('english', 'fruit fruit fruit') WHERE source=$1`, [sourceKey(first)]);
  const [item] = await indexed(db, allowed);
  assert.ok(await annotate(db, allowed, 'y', item.revision, evidence));
  assert.deepEqual(await names(db, allowed, 'fruit'), ['fruit.jpg']);
  assert.deepEqual(await names(db, allowed, 'apples'), ['fruit.jpg']);
  assert.deepEqual(await names(db, first, 'apples'), Array(5).fill('fruit.jpg'));
});

async function snapshot(db, handle) {
  return (await db.query(`SELECT n.entry, f.name, f.metadata, f.terms, f.description, f.embedding
    FROM nodes n LEFT JOIN files f USING(source, remote_id)
    WHERE n.source=$1 ORDER BY n.remote_id`, [sourceKey(handle)])).rows;
}

for (const identity of [drop, graph]) {
  run(identity.provider + ': seeded cross-page moves, rename storm and exclusion boundaries', async t => {
    const db = await fixture(t);
    const handles = await Promise.all(['oracle', 'incremental'].map(runner =>
      register(db, {...identity, account: runner}, {runner, exclusions: ['/private']})));
    const isDrop = identity === drop;
    const page = isDrop ? dbx : ms;
    const directory = path => isDrop ? folder('dir', '/' + path) : dir('dir', path);
    const item = (i, path, name) => isDrop ? file('f' + i, '/' + path + '/' + name)
      : child('f' + i, name, 'dir');
    let token = 0;
    async function both(entries, more = false) {
      const input = page('p' + ++token, entries, more);
      const [a,b] = await Promise.all(handles.map(h => send(db,h,input)));
      assert.deepEqual(b, a);
      if (!more) assert.deepEqual(await snapshot(db, handles[1]), await snapshot(db, handles[0]));
      else for (const h of handles) assert.deepEqual(await names(db,h,'fruit'), []);
      return a.changed;
    }
    for (let i = 0; i < 3; i++) {
      await both(Array.from({length: 200}, (_, j) => item(200*i+j, 'original', j+'-'+i+'.jpg')), true);
    }
    assert.equal(await both([...(isDrop ? [] : [root]), directory('original')]), 600);
    const revisions = [];
    for (const h of handles) {
      const [first] = await indexed(db,h);
      revisions.push(first.revision);
      assert.ok(await annotate(db,h,'f0',first.revision,evidence));
    }
    let seed = 1214;
    const seen = new Set();
    for (let round = 0; round < 4; round++) {
      const moves = Array.from({length: 180}, (_, j) => {
        seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
        const i = seed % 600;
        seen.add(i);
        return item(i,'original','rename-' + round + '-' + j + '.jpg');
      });
      await both(moves, true);
    }
    assert.ok(seen.size > 300);
    assert.equal(await both([directory('private2')]), 0);
    for (const h of handles) assert.equal((await find(db,[h],'fruit')).rows.length, 1);
    assert.equal(await both([directory('private')]), 0);
    for (const h of handles) assert.equal((await indexed(db,h)).length, 0);
    assert.equal(await both([directory('public')]), 600);
    for (const [i,h] of handles.entries()) {
      assert.equal(await annotate(db,h,'f0',revisions[i],evidence), false);
      assert.deepEqual(await names(db,h,'fruit'), []);
    }
  });
}

run('Dropbox: preserve early destination children but moved children win collisions', async t => {
  const db = await fixture(t);
  for (const runner of ['oracle','incremental']) {
    const h = await register(db, {...drop, account: runner}, {runner});
    await send(db,h,dbx('seed',[folder('d','/old'), file('a','/old/a.jpg'), file('b','/old/b.jpg')]));
    await send(db,h,dbx('step',[file('a','/new/a.jpg'),file('c','/new/b.jpg')],true));
    await send(db,h,dbx('done',[folder('d','/new')]));
    assert.deepEqual((await indexed(db,h)).map(r => r.remote_id), ['a','b']);
  }
});

run('incremental: refuse an oversized page without skipping the checkpoint', async t => {
  const db = await fixture(t);
  const h = await register(db, graph, {runner:'incremental'});
  const ticket = await claim(db,h);
  await assert.rejects(commitPage(db,ticket,ms('large',Array(513).fill(root))), /oversize/);
  await commitPage(db,ticket,ms('ok',[root]));
  assert.deepEqual((await db.query('SELECT * FROM pending')).rows, []);
});
