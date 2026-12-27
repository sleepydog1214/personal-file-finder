// S1 fixture decoder. No HTTP, OAuth, provider SDK or file access.
// Whitelist fields instead of saving raw pages or exception payloads.
function requireField(ok) {
  if (!ok) throw Error('invalid synthetic page');
}

function value(s) {
  requireField(typeof s === 'string' && s.trim() && !/[\x00-\x1f]/.test(s));
  return s;
}

function segment(s) {
  requireField(!value(s).includes('/') && s !== '.' && s !== '..');
  return s;
}

export function sourceKey({provider, account, drive}) {
  requireField(provider === 'dropbox' || provider === 'onedrive');
  return JSON.stringify([provider, value(account), value(drive)]);
}

function record(s) {
  return s && typeof s === 'object' && !Array.isArray(s);
}

function dropboxEntry(entry) {
  requireField(record(entry));
  const path = value(entry.path_lower);
  requireField(path.startsWith('/'));
  path.slice(1).split('/').forEach(segment);
  const type = entry['.tag'];
  if (type === 'deleted') return {path, removed: true};
  requireField(type === 'file' || type === 'folder');
  return {id: value(entry.id), name: segment(entry.name), path, folder: type === 'folder',
    stamp: type === 'file' ? value(entry.rev) : null};
}

function graphEntry(entry, drive) {
  requireField(record(entry));
  const id = value(entry.id);
  const ref = entry.parentReference;
  if (ref?.driveId !== undefined) requireField(ref.driveId === drive);
  if (Object.hasOwn(entry, 'deleted')) {
    requireField(record(entry.deleted));
    return {id, removed: true};
  }
  if (Object.hasOwn(entry, 'root')) {
    requireField(record(entry.root) && record(entry.folder));
    return {id, folder: true, root: true, name: ''};
  }
  requireField(Boolean(record(entry.file)) !== Boolean(record(entry.folder)));
  return {id, name: segment(entry.name), parent: value(ref?.id),
    folder: !!entry.folder, stamp: entry.file ? value(entry.cTag ?? entry.eTag) : null};
}

// Links in these fixtures are inert. Only accept the simulated personal root
// delta endpoint, not arbitrary URLs, alternate hosts, ports or credentials.
export const delta = 'https://graph.microsoft.com/v1.0/me/drive/root/delta';

export function decode({provider, drive}, page) {
  requireField(record(page));
  if (provider === 'dropbox') {
    requireField(typeof page.has_more === 'boolean' && Array.isArray(page.entries));
    return {cursor: value(page.cursor), more: page.has_more, events: page.entries.map(dropboxEntry)};
  }
  const next = page['@odata.nextLink'];
  const last = page['@odata.deltaLink'];
  requireField((next === undefined) !== (last === undefined) && Array.isArray(page.value));
  const cursor = value(next === undefined ? last : next);
  requireField(cursor.startsWith(delta + '?') && !cursor.includes('#'));
  const link = new URL(cursor);
  const token = next !== undefined ? '$skiptoken' : '$deltatoken';
  requireField(link.searchParams.size === 1 && link.searchParams.get(token));
  return {cursor, more: next !== undefined, events: page.value.map(e => graphEntry(e, drive))};
}
