import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openCatalog} from '../catalog.js';
import {sourceKey} from '../providers.js';
import {claim, commitPage, connect, disconnect, defer, reset} from '../sync.js';
import {fixtures, states} from './fixtures.js';
import {createSession} from './session.js';
import {page} from './page.js';
import {startPreview} from './server.js';

async function setup(t) {
  const db = await openCatalog();
  t.after(() => db.close());
  const demo = await fixtures(db);
  const session = createSession(db, demo.handles, demo.stale);
  return {db, ...demo, ...session};
}

const tax = 'My tax return from 2023';

test('Explain locations, competing years, text and simulated concept matches without exposing grants', async t => {
  const {search, handles} = await setup(t);
  const result = await search(tax);
  assert.deepEqual(result.hits.map(h => [h.provider, h.year, h.otherYear]),
    [['onedrive', '2023', false], ['dropbox', '2022', true]]);
  const html = page({query: tax, phase: 'complete', result});
  assert.match(html, /Tax year: 2023/);
  assert.match(html, /Different year/);
  assert.match(html, /Documents/);
  for (const h of handles) {
    assert.ok(!JSON.stringify(result).includes(h.grant));
    assert.ok(!html.includes(sourceKey(h)));
  }
  const {hits} = await search('bowl of fruit');
  assert.ok(hits.some(h => h.reason.includes('Description')));
  assert.ok(hits.some(h => h.reason.includes('Similar concepts')));
  assert.equal((await search('Reel')).hits[0].reason, 'Name or folder');
  assert.ok((await search('flowers in a backyard')).hits.some(h => h.comment?.includes('roses')));
});

test('Partial, stale, paused and disconnected drives are filtered before ranking, not counted as misses', async t => {
  const {simulate, search, handles, stale} = await setup(t);
  for (const phase of states.slice(1)) {
    await simulate(phase);
    const result = await search(tax);
    assert.equal(result.ready, 1);
    assert.equal(result.coverage[1].phase, phase);
    assert.deepEqual(result.hits.map(h => h.provider), ['dropbox']);
    const html = page({query: tax, phase, result});
    assert.match(html, /incomplete/);
    assert.match(html, /Other years/);
    assert.doesNotMatch(html, /Tax year: 2023/);
    const none = await search('xylophone');
    assert.match(page({query:'xylophone', phase, result:none}), /No matches on ready drives/);
  }
  await simulate('complete');
  assert.equal((await search(tax)).ready, 2);
  assert.match(page({query:'xylophone', phase:'complete', result:await search('xylophone')}), /<h2[^>]*>No matches</);
  for (const h of handles) stale.add(h.grant);
  const unavailable = page({query:tax, phase:'stale', result:await search(tax)});
  assert.match(unavailable, /Search unavailable/);
  assert.doesNotMatch(unavailable, /No matches|class="file"/);
});

test('Mock actions are session-local, one-use and short-lived; a new search clears old references', async t => {
  const {db, handles, stale} = await setup(t);
  let now = 1000;
  const s = createSession(db, handles, stale, () => now);
  const issue = async () => (await s.search(tax)).hits[0].ref;
  const ref = await issue();
  assert.equal(await createSession(db, handles, stale).act(ref, 'open'), false);
  assert.equal(await s.act('unknown', 'open'), false);
  assert.equal(await s.act(ref, 'open'), true);
  assert.equal(await s.act(ref, 'download'), false);
  assert.equal(await s.act(await issue(), 'delete'), false);
  const old = await issue();
  const expired = await issue();
  assert.equal(await s.act(old, 'open'), false);
  now += 300_000;
  assert.equal(await s.act(expired, 'download'), false);
  assert.equal(await s.act(await issue(), 'download'), true);
  const paused = await issue();
  stale.add(handles[1].grant);
  assert.equal(await s.act(paused, 'download'), false);
});

test('Block old actions during unpublished updates, reset, revoked grant and reconnect with reused IDs', async t => {
  const {db, handles, simulate, search, act} = await setup(t);
  const issue = async () => (await search(tax)).hits[0].ref;
  const ticket = await issue();
  const graph = handles[1];
  await defer(db, await claim(db, graph), 0);
  assert.equal(await act(ticket,'download'), false);
  const drop = handles[0];
  const ref = await issue();
  await reset(db, await claim(db, drop));
  assert.equal(await act(ref, 'open'), false);
  await simulate('disconnected');
  await simulate('complete');
  const prior = await issue();
  const grant = handles[1].grant;
  await simulate('disconnected');
  await simulate('complete');
  assert.notEqual(handles[1].grant, grant);
  assert.equal(await act(prior, 'open'), false);
  const current = await issue();
  await disconnect(db, handles[1]);
  assert.equal(await act(current, 'download'), false);
  assert.deepEqual((await search(tax)).hits, []);
});

test('At click time reject a rename, content edit, hidden move and removal even with the same stable ID', async t => {
  const db = await openCatalog();
  t.after(() => db.close());
  const d = await connect(db, {provider:'dropbox', account:'demo', drive:'copy'},
    {runner:'incremental', exclusions:['/private']});
  const session = createSession(db,[d]);
  let n = 0;
  const send = async (entries, has_more = false) => commitPage(db, await claim(db,d),
    {cursor: String(++n), entries, has_more});
  const item = (path_lower, rev = 'a') => ({'.tag':'file', id:'x', rev, path_lower, name:'copy.jpg'});
  await send([item('/album/copy.jpg')]);
  const ref = async () => (await session.search('copy')).hits[0].ref;
  const pending = await ref();
  await send([], true);
  assert.equal(await session.act(pending,'open'), false);
  await send([]);
  for (const event of [item('/new/copy.jpg'), item('/new/copy.jpg','b'), item('/private/copy.jpg','b')]) {
    const old = await ref();
    await send([event]);
    assert.equal(await session.act(old,'download'), false);
  }
  assert.equal((await session.search('copy')).hits.length, 0);
  await send([item('/public/copy.jpg','b')]);
  const old = await ref();
  await send([{'.tag':'deleted', path_lower:'/public/copy.jpg'}]);
  assert.equal(await session.act(old,'open'), false);
});

test('Loopback forms return escaped HTML, reject foreign posts and never redirect or download', async t => {
  const viewer = await startPreview();
  t.after(() => viewer.close());
  const {origin} = viewer;
  const post = (data, site = origin) => fetch(origin, {method:'POST', headers:{Origin:site,
    'Content-Type':'application/x-www-form-urlencoded'}, body:new URLSearchParams(data), redirect:'error'});
  const initial = await fetch(origin);
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get('cache-control'),'no-store');
  assert.match(initial.headers.get('content-security-policy'), /default-src 'none'/);
  const html = await initial.text();
  const ticket = html.match(/name="ref"[^>]*value="([^"]+)"/)[1];
  assert.doesNotMatch(html, /https?:|<script|<a |grant_id|remote_id|deltatoken/);
  assert.equal((await post({action:'open', ref:ticket},'https://invalid.example')).status,403);
  const action = await post({action:'download', ref:ticket});
  assert.equal(action.headers.get('content-disposition'), null);
  assert.match(await action.text(), /Download simulated/);
  assert.match(await (await post({action:'open', ref:ticket})).text(), /expired/);
  assert.equal((await post({phase:'other',query:'file'})).status,400);
  assert.equal((await post({phase:'complete',query:'a'.repeat(2050)})).status,413);
  const escaped = await (await post({phase:'paging',query:'"><script>garden</script>'})).text();
  assert.doesNotMatch(escaped, /<script>/);
  assert.match(escaped, /&lt;script&gt;/);
  assert.match(escaped, /incomplete/);
});
