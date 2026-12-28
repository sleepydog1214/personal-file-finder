// Hand-authored listings and evidence only. No API calls or real URLs.
import {randomUUID} from 'node:crypto';
import {createSession} from './session.js';
import {delta, sourceKey} from '../providers.js';
import {connect, disconnect, claim, commitPage, defer, reset, annotate, find} from '../sync.js';

const records = [
  ['dropbox', 'Still life', 'DSC_0084.jpg', 'Red apples and pears in a ceramic bowl on a kitchen table.', ['fruit', 'bowl']],
  ['onedrive', 'Kitchen', 'IMG_1420.jpg', 'A blue dish filled with oranges and green grapes.', ['produce', 'dish']],
  ['dropbox', 'Garden', 'DSC_0241.jpg', 'Pink roses bloom beside a backyard fence.', ['flowers', 'backyard']],
  ['onedrive', 'Outdoors', 'IMG_1285.jpg', 'White blossoms behind the house near the patio.', ['blossoms']],
  ['onedrive', 'Documents', 'scan_004.pdf', 'Federal income tax return, Form 1040.', ['tax', 'filing'], '2023'],
  ['dropbox', 'Archive', 'scan_078.pdf', 'Federal income tax return, Form 1040.', ['tax', 'filing'], '2022'],
  ['dropbox', 'Family films', 'Reel-03.avi'],
];

// Offered operations follow the committed inventory phase, not a posted status.
export const operations = {
  complete: ['pause', 'update', 'stale', 'rebuild', 'purge'],
  paging: ['finish', 'pause', 'rebuild', 'purge'],
  reset: ['finish', 'purge'],
  interrupted: ['resume', 'rebuild', 'purge'],
  stale: ['refresh', 'rebuild', 'purge'],
  disconnected: ['reconnect'],
};

function listing(provider) {
  const entries = [], samples = new Map();
  if (provider === 'onedrive') entries.push({id: 'root', root: {}, folder: {}});
  for (const [i, [drive, folder, name, comment, tags, year]] of records.entries()) {
    if (provider !== drive) continue;
    const id = 'item-' + i;
    if (provider === 'dropbox') {
      entries.push({'.tag': 'file', id, name, path_lower: ('/' + folder + '/' + name).toLowerCase(), rev: 'one'});
    } else {
      entries.push({id: 'dir-' + i, name: folder, folder: {}, parentReference: {id: 'root'}},
        {id, name, file: {}, parentReference: {id: 'dir-' + i}, cTag: 'one'});
    }
    if (comment) samples.set(id, {comment, tags, year, kind: year ? 'return' : 'photo'});
  }
  return {entries, samples};
}

// Each listing has two pages. A saved continuation means the first page
// survived an interruption. Never treat a missing final page as a deletion.
function nextCursor(provider) {
  return provider === 'dropbox' ? 'second' : delta + '?$skiptoken=second';
}

function feed(provider, entries, more) {
  if (provider === 'dropbox') {
    return {entries, has_more: more, cursor: more ? nextCursor(provider) : 'end'};
  }
  return more
    ? {value: entries, '@odata.nextLink': nextCursor(provider)}
    : {value: entries, '@odata.deltaLink': delta + '?$deltatoken=end'};
}

async function publish(db, handle, stopAfterFirst = false) {
  const {provider} = handle;
  const {entries, samples} = listing(provider);
  const split = Math.ceil(entries.length / 2);
  let ticket = await claim(db, handle);
  if (ticket.cursor !== nextCursor(provider)) {
    await commitPage(db, ticket, feed(provider, entries.slice(0, split), true));
    if (stopAfterFirst) return;
    ticket = await claim(db, handle);
  }
  await commitPage(db, ticket, feed(provider, entries.slice(split), false));
  const {rows} = await db.query(
    'SELECT remote_id, revision FROM files WHERE source=$1 AND description IS NULL', [sourceKey(handle)]);
  for (const row of rows) {
    const sample = samples.get(row.remote_id);
    if (sample && !await annotate(db, handle, row.remote_id, row.revision, sample)) {
      throw Error('fixture not ready');
    }
  }
}

async function seed(db, provider) {
  const handle = await connect(db, {provider, account: 'fixture', drive: 'sample'}, {runner: 'incremental'});
  try {
    await publish(db, handle);
    return handle;
  } catch (error) {
    await disconnect(db, handle);
    throw error;
  }
}

export async function fixtures(db) {
  const handles = [await seed(db, 'dropbox'), await seed(db, 'onedrive')];
  const stale = new Set();
  const session = createSession(db, handles, stale);
  // Per-drive version, not a grant. A stale form cannot purge a new connection.
  const versions = new Map(handles.map(h => [h.provider, randomUUID()]));
  return {
    handles, stale, session, versions,
    async simulate(provider, operation) {
      const i = handles.findIndex(h => h.provider === provider);
      if (i < 0) return false;
      const h = handles[i];
      const {coverage: [state]} = await find(db, [h], '', 'hybrid', stale);
      if (!operations[state.phase]?.includes(operation)) return false;
      session.forget(h.grant);
      switch (operation) {
        case 'purge':
          await disconnect(db, h);
          // Keep the coverage slot, not the grant. A fresh grant is explicit.
          handles[i] = {provider, account: h.account, drive: h.drive, grant: null};
          break;
        case 'reconnect':
          handles[i] = await seed(db, provider);
          break;
        case 'pause':
          await defer(db, await claim(db, h), 0);
          break;
        case 'update':
          await publish(db, h, true);
          break;
        case 'rebuild':
          await reset(db, await claim(db, h));
          break;
        case 'stale':
          stale.add(h.grant);
          break;
        case 'resume':
        case 'refresh':
        case 'finish':
          await publish(db, h);
          break;
      }
      if (operation !== 'stale') stale.delete(h.grant);
      versions.set(provider, randomUUID());
      return true;
    },
  };
}
