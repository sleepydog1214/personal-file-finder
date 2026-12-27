import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {fixtures, key} from './corpus.js';
import {applyPage, ingest, modes, openCatalog, search} from './catalog.js';
import {evaluate} from './benchmark.js';

test('corpus has enough matches, hard negatives and cross-drive copies', () => {
  const {items, cases} = fixtures();
  assert.equal(new Set(items.map(key)).size, items.length);
  assert.equal(new Set(items.map(i => i.id)).size, items.length / 2);
  for (const [index, {expected}] of cases.entries()) {
    const family = items.filter(i => Math.floor(Number(i.id) / 100) === index + 1);
    const matches = family.filter(i => expected.has(key(i)));
    assert.ok(new Set(matches.map(i => i.sample.comment)).size >= 10);
    assert.ok(new Set(family.filter(i => !expected.has(key(i))).map(i => i.sample.comment)).size >= 20);
    assert.equal(new Set(matches.map(i => i.provider)).size, 2);
    assert.ok(matches.length > new Set(matches.map(i => i.sample.comment)).size);
  }
});

test('ranking and negative controls on the same frozen index', async t => {
  const db = await openCatalog();
  t.after(() => db.close());
  const {items, cases} = fixtures();
  await ingest(db, items);
  const scores = await evaluate(db, cases);
  for (const anchor of scores.filter(s => !s.variant && s.mode === 'hybrid')) {
    assert.ok(anchor.first > 0 && anchor.first <= 5, JSON.stringify(anchor));
  }
  const variants = scores.filter(s => s.mode === 'hybrid' && s.split === 'evaluation');
  assert.equal(variants.length, 6);
  for (const row of variants) assert.ok(row.precision >= 0.8, JSON.stringify(row));
  for (const mode of modes) {
    assert.deepEqual(await search(db, '  !!! ', mode), []);
    assert.deepEqual(await search(db, 'telescope', mode), []);
    assert.deepEqual(await search(db, 'a the of', mode), []);
  }
});

test('vector-only recall, copies and filename-only fallback', async t => {
  const db = await openCatalog();
  t.after(() => db.close());
  const {items, cases} = fixtures();
  // Control: a synonym absent from this caption and filename can only
  // be retrieved by the vector list. Both providers must retain their copy.
  {
    const annotated = {id: 'same', name: 'opaque.jpg', modified: 2024, version: 1,
      sample: {comment: 'A pear', tags: [], kind: 'photo'}};
    const pair = ['dropbox', 'onedrive'].map(provider => ({...annotated, provider}));
    await ingest(db, pair);
    assert.deepEqual(await search(db, 'fruit', 'described'), []);
    assert.deepEqual((await search(db, 'fruit', 'hybrid')).map(key), pair.map(key));
  }
  await db.exec("TRUNCATE checkpoints CASCADE");
  await ingest(db, items);
  const docs = await search(db, cases[2].queries[0], 'hybrid');
  assert.equal(docs.length, 5);
  for (const row of docs) {
    assert.equal(row.evidence.year, 2023);
    assert.equal(row.evidence.kind, 'return');
    assert.equal(row.evidence.page, 1);
  }
  const control = {provider: 'dropbox', id: 'control', version: 1,
    name: 'telescope.jpg', modified: 2025, sample: null};
  await applyPage(db, control.provider, 2, [control]);
  for (const mode of modes) {
    const rows = await search(db, 'telescope', mode);
    assert.deepEqual(rows.map(key), [key(control)]);
    assert.equal(rows[0].evidence, null);
  }
});

test('rollback, committed restart, replay, rename, replacement and source purge', async t => {
  await mkdir('../../scratch', {recursive: true});
  const dir = await mkdtemp('../../scratch/search-db-');
  let db = await openCatalog(dir);
  t.after(async () => {
    await db.close();
    await rm(dir, {recursive: true, force: true});
  });
  const item = {provider: 'onedrive', id: '1', version: 1, name: 'IMG.jpg', modified: 2024,
    sample: {comment: 'Telescope on a hill', tags: ['stars'], kind: 'photo'}};
  const duplicate = {...item, provider: 'dropbox'};
  const count = async table => (await db.query('SELECT count(*)::int AS n FROM ' + table)).rows[0].n;
  // Fail on item two, after the first SQL write but before checkpointing.
  await assert.rejects(applyPage(db, item.provider, 1, [item, duplicate]), /wrong source/);
  assert.equal(await count('files'), 0);
  assert.equal(await count('checkpoints'), 0);
  assert.equal(await applyPage(db, item.provider, 1, [item, item]), 1);
  await db.close();
  db = await openCatalog(dir);
  const never = () => assert.fail('unchanged content reanalyzed');
  assert.equal(await applyPage(db, item.provider, 1, [item], never), 0);
  await assert.rejects(applyPage(db, item.provider, 3, [item]), /missing page/);
  const rename = {...item, name: 'observatory.jpg'};
  assert.equal(await applyPage(db, item.provider, 2, [rename], never), 0);
  assert.deepEqual((await search(db, 'observatory', 'metadata')).map(key), [key(item)]);
  assert.equal(await applyPage(db, duplicate.provider, 1, [duplicate]), 1);
  const find = async () => (await search(db, 'telescope', 'hybrid')).map(key).sort();
  assert.deepEqual(await find(), [key(duplicate), key(item)]);
  const changed = {...rename, version: 2, sample: null};
  await assert.rejects(applyPage(db, item.provider, 3, [changed], () => { throw Error('refusal'); }), /refusal/);
  assert.deepEqual(await find(), [key(duplicate), key(item)]);
  assert.equal(await applyPage(db, item.provider, 3, [changed, item]), 1);
  assert.deepEqual(await find(), [key(duplicate)]);
  const {rows: [row]} = await db.query("SELECT embedding, description FROM files WHERE source='onedrive'");
  assert.equal(row.embedding, null);
  assert.equal(row.description, null);
  await db.query('DELETE FROM checkpoints WHERE source=$1', [duplicate.provider]);
  assert.deepEqual(await find(), []);
  assert.equal(await count('files'), 1);
});
