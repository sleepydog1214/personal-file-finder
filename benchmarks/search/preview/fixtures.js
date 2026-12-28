// Hand-authored listings and evidence only. No API calls or real URLs.
import {delta, sourceKey} from '../providers.js';
import {connect, disconnect, claim, commitPage, defer, annotate} from '../sync.js';

const records = [
  ['dropbox', 'Still life', 'DSC_0084.jpg', 'Red apples and pears in a ceramic bowl on a kitchen table.', ['fruit', 'bowl']],
  ['onedrive', 'Kitchen', 'IMG_1420.jpg', 'A blue dish filled with oranges and green grapes.', ['produce', 'dish']],
  ['dropbox', 'Garden', 'DSC_0241.jpg', 'Pink roses bloom beside a backyard fence.', ['flowers', 'backyard']],
  ['onedrive', 'Outdoors', 'IMG_1285.jpg', 'White blossoms behind the house near the patio.', ['blossoms']],
  ['onedrive', 'Documents', 'scan_004.pdf', 'Federal income tax return, Form 1040.', ['tax', 'filing'], '2023'],
  ['dropbox', 'Archive', 'scan_078.pdf', 'Federal income tax return, Form 1040.', ['tax', 'filing'], '2022'],
  ['dropbox', 'Family films', 'Reel-03.avi'],
];

export const states = ['complete', 'paging', 'interrupted', 'stale', 'disconnected'];

async function seed(db, provider) {
  const handle = await connect(db, {provider, account: 'fixture', drive: 'sample'}, {runner: 'incremental'});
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
  await commitPage(db, await claim(db, handle), provider === 'dropbox'
    ? {entries, has_more: false, cursor: 'end'}
    : {value: entries, '@odata.deltaLink': delta + '?$deltatoken=end'});
  const {rows} = await db.query('SELECT remote_id, revision FROM files WHERE source=$1', [sourceKey(handle)]);
  for (const row of rows) {
    const sample = samples.get(row.remote_id);
    if (sample && !await annotate(db, handle, row.remote_id, row.revision, sample)) throw Error('fixture not ready');
  }
  return handle;
}

// Deliberately change one source at a time. The other stays searchable.
export async function fixtures(db) {
  const handles = [await seed(db, 'dropbox'), await seed(db, 'onedrive')];
  const stale = new Set();
  let phase = 'complete';
  return {
    handles, stale,
    async simulate(next) {
      if (!states.includes(next)) throw Error('unknown scenario');
      if (next === phase) return;
      stale.clear();
      await disconnect(db, handles[1]);
      if (next !== 'disconnected') {
        handles[1] = await seed(db, 'onedrive');
        const h = handles[1];
        if (next === 'stale') stale.add(h.grant);
        if (next === 'paging') await commitPage(db, await claim(db, h),
          {value: [], '@odata.nextLink': delta + '?$skiptoken=next'});
        if (next === 'interrupted') await defer(db, await claim(db, h), 60_000);
      }
      phase = next;
    },
  };
}
