import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openCatalog} from '../catalog.js';
import {sourceKey} from '../providers.js';
import {claim, commitPage, connect, disconnect, defer, reset} from '../sync.js';
import {fixtures} from './fixtures.js';
import {createSession} from './session.js';
import {page} from './page.js';
import {startPreview} from './server.js';

async function setup(t) {
  const db = await openCatalog();
  t.after(() => db.close());
  const demo = await fixtures(db);
  return {db, ...demo, ...demo.session};
}

const tax = 'My tax return from 2023';

test('Explain locations, competing years, text and simulated concept matches without exposing grants', async t => {
  const {search, handles, versions} = await setup(t);
  const result = await search(tax);
  assert.deepEqual(result.hits.map(h => [h.provider, h.year, h.otherYear]),
    [['onedrive', '2023', false], ['dropbox', '2022', true]]);
  const html = page({query: tax, versions, result});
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
  const {simulate, search, handles, stale, versions} = await setup(t);
  for (const [change, phase] of [['update','paging'], ['pause','interrupted'],
    ['rebuild','reset'], ['finish','complete'], ['stale','stale'], ['purge','disconnected']]) {
    assert.ok(await simulate('onedrive', change));
    if (phase === 'complete') continue;
    const result = await search(tax);
    assert.equal(result.ready, 1);
    assert.equal(result.coverage[1].phase, phase);
    assert.deepEqual(result.hits.map(h => h.provider), ['dropbox']);
    const html = page({query: tax, versions, result});
    assert.match(html, /incomplete/);
    assert.match(html, /Other years/);
    assert.doesNotMatch(html, /Tax year: 2023/);
    const none = await search('xylophone');
    assert.match(page({query:'xylophone', versions, result:none}), /No matches on ready drives/);
  }
  await simulate('onedrive', 'reconnect');
  assert.equal((await search(tax)).ready, 2);
  assert.match(page({query:'xylophone', versions, result:await search('xylophone')}), /<h2[^>]*>No matches</);
  for (const h of handles) stale.add(h.grant);
  const unavailable = page({query:tax, versions, result:await search(tax)});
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
  const {db, handles, simulate, search, act, stale} = await setup(t);
  const issue = async () => (await search(tax)).hits[0].ref;
  const ticket = await issue();
  const graph = handles[1];
  await defer(db, await claim(db, graph), 0);
  assert.equal(await act(ticket,'download'), false);
  const drop = handles[0];
  const ref = await issue();
  await reset(db, await claim(db, drop));
  assert.equal(await act(ref, 'open'), false);
  await simulate('onedrive', 'purge');
  await simulate('onedrive', 'reconnect');
  const prior = await issue();
  const grant = handles[1].grant;
  await simulate('onedrive', 'stale');
  await simulate('onedrive', 'purge');
  await simulate('onedrive', 'reconnect');
  assert.notEqual(handles[1].grant, grant);
  assert.equal(stale.size, 0);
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
  assert.equal((await post({query:'a'.repeat(2050)})).status,413);
  const escaped = await (await post({query:'"><script>garden</script>'})).text();
  assert.doesNotMatch(escaped, /<script>/);
  assert.match(escaped, /&lt;script&gt;/);
  assert.match(escaped, /&gt;/);
});

async function inventory(db, handle) {
  const source = sourceKey(handle);
  // Prove removal, not just that a grant filter hid results. Include every
  // source-owned relation, even tables unused by a particular runner.
  const tables = ['checkpoints', 'inventories', 'nodes', 'files', 'working', 'pending', 'seen_pages', 'searchable'];
  const {rows: owned} = await db.query(`SELECT table_name FROM information_schema.columns
    WHERE table_schema='public' AND column_name='source' ORDER BY table_name`);
  assert.deepEqual(owned.map(row => row.table_name), [...tables].sort());
  const rows = {};
  for (const table of tables) {
    rows[table] = (await db.query('SELECT * FROM ' + table + ' WHERE source=$1 ORDER BY 1,2', [source])).rows;
  }
  return rows;
}

for (const provider of ['dropbox','onedrive']) {
  test(provider + ': pause mid-feed, resume without resetting the cursor, then rebuild', async t => {
    const {db, handles, search, simulate, act} = await setup(t);
    const h = handles.find(h => h.provider === provider);
    const other = handles.find(h => h.provider !== provider);
    const baseline = await inventory(db, h);
    const peer = await inventory(db, other);
    const result = await search(tax);
    const ref = result.hits.find(row => row.provider === provider).ref;
    const peerRef = result.hits.find(row => row.provider !== provider).ref;
    assert.ok(await simulate(provider, 'update'));
    const staged = await inventory(db, h);
    assert.ok(staged.seen_pages.length > 0);
    assert.ok(staged.working.some(r => r.dirty));
    assert.equal(staged.searchable.length, 0);
    assert.ok(await simulate(provider, 'pause'));
    const paused = await inventory(db, h);
    assert.deepEqual(paused.working, staged.working);
    assert.deepEqual(paused.seen_pages, staged.seen_pages);
    assert.equal(paused.inventories[0].cursor_value, staged.inventories[0].cursor_value);
    assert.equal(await simulate(provider, 'finish'), false);
    assert.ok(await simulate(provider, 'resume'));
    const recovered = await inventory(db, h);
    assert.deepEqual(recovered.files, baseline.files);
    assert.equal(recovered.inventories[0].grant_id, h.grant);
    assert.equal(recovered.inventories[0].epoch, baseline.inventories[0].epoch);
    assert.equal(recovered.seen_pages.length, 0);
    // No intervening search to flush refs. Even after recovery with identical
    // rows, the old reference must be gone while the peer ref still works.
    assert.equal(await act(ref,'open'), false);
    assert.equal(await act(peerRef,'download'), true);
    assert.ok(await simulate(provider, 'rebuild'));
    const rebuilding = await inventory(db, h);
    assert.equal(rebuilding.inventories[0].epoch, baseline.inventories[0].epoch + 1);
    assert.equal(rebuilding.working.length, 0);
    assert.equal(rebuilding.searchable.length, 0);
    assert.deepEqual(rebuilding.files, baseline.files);
    assert.ok(await simulate(provider, 'finish'));
    assert.deepEqual((await inventory(db, h)).files, baseline.files);
    assert.deepEqual(await inventory(db, other), peer);
    assert.equal((await search(tax)).ready, 2);
  });

  test(provider + ': purge while staged clears all catalog state and fences workers across reconnect', async t => {
    const {db, handles, simulate, search, act, stale} = await setup(t);
    const h = handles.find(h => h.provider === provider);
    const other = handles.find(item => item.provider !== provider);
    const peer = await inventory(db, other);
    const {hits} = await search(tax);
    const old = hits.find(hit => hit.provider === provider).ref;
    const live = hits.find(hit => hit.provider !== provider).ref;
    assert.ok(await simulate(provider, 'update'));
    await simulate(provider, 'pause');
    const staged = await inventory(db, h);
    for (const table of ['files','nodes','seen_pages','working']) assert.ok(staged[table].length);
    const delayed = await claim(db, h);
    assert.ok(await simulate(provider, 'purge'));
    assert.equal(stale.has(h.grant), false);
    assert.ok(!handles.some(x => x.grant === h.grant));
    for (const [table, rows] of Object.entries(await inventory(db,h))) assert.deepEqual(rows, [], table);
    assert.equal(await simulate(provider,'resume'), false);
    assert.equal(await act(live,'download'), true);
    assert.deepEqual(await inventory(db, other), peer);
    assert.ok(await simulate(provider, 'reconnect'));
    const replacement = handles.find(item => item.provider === provider);
    assert.notEqual(replacement.grant,h.grant);
    await assert.rejects(commitPage(db, delayed, {}), /stale page/);
    assert.equal(await act(old,'open'), false);
    await disconnect(db, h);
    assert.equal((await search(tax)).ready, 2);
    assert.deepEqual(await inventory(db, other), peer);
  });
}

test('Independent forms retain the query through total outage, reconnect, partial misses and full recovery', async t => {
  const viewer = await startPreview();
  t.after(() => viewer.close());
  const {origin} = viewer;
  const post = async values => {
    const response = await fetch(origin, {method:'POST', headers:{Origin:origin,
      'Content-Type':'application/x-www-form-urlencoded'}, body:new URLSearchParams(values)});
    assert.equal(response.status, 200);
    return response.text();
  };
  const control = (html, drive, change) => {
    const form = html.split('</form>').find(part => part.includes('name="drive" value="' + drive + '"'));
    assert.ok(form, 'Missing drive control for ' + drive);
    assert.ok(form.includes('name="change" value="' + change + '"'));
    const version = form.match(/name="version" value="([^"]+)"/)[1];
    return {drive, change, version};
  };
  let html = await post({query:tax});
  assert.match(html, /Tax year: 2023/);
  const purge = control(html, 'onedrive', 'purge');
  const pause = control(html, 'dropbox', 'pause');
  html = await post(purge);
  assert.match(html,/incomplete/);
  assert.doesNotMatch(html, /Tax year: 2023/);
  html = await post(pause);
  assert.match(html, /Search unavailable/);
  assert.doesNotMatch(html, /No matches|class="file"|name="ref"/);
  html = await post(control(html, 'dropbox', 'purge'));
  assert.match(html, /Search unavailable/);
  assert.doesNotMatch(html, /No matches|name="ref"/);
  html = await post(control(html, 'onedrive', 'reconnect'));
  assert.match(html, /Tax year: 2023/);
  assert.doesNotMatch(html, /Tax year: 2022/);
  html = await post(purge);
  assert.match(html, /status changed/);
  assert.match(html, /Tax year: 2023/);
  html = await post(control(html, 'dropbox', 'reconnect'));
  assert.match(html, /Tax year: 2022/);
  assert.doesNotMatch(html, /incomplete/);
  html = await post({query:'xylophone'});
  assert.match(html, />No matches<\/h2>/);
  for (const drive of ['onedrive', 'dropbox']) html = await post(control(html, drive, 'pause'));
  assert.match(html, /Search unavailable/);
  html = await post(control(html, 'dropbox', 'resume'));
  assert.match(html, /No matches on ready drives/);
  html = await post(control(html, 'onedrive', 'resume'));
  assert.match(html, />No matches<\/h2>/);
  assert.doesNotMatch(html, /incomplete/);
});
