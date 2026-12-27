// Small-drive correctness oracle. Only the completed change set is reconciled;
// do not infer a Graph subtree deletion or a missing file from a single page.
function dropbox(previous, events) {
  const paths = new Map(previous.map(e => [e.path, e]));
  const ids = new Map(previous.map(e => [e.id, e.path]));
  function remove(path) {
    // A child can precede explicit metadata for its parent.
    if (paths.has(path) && !paths.get(path).folder) {
      ids.delete(paths.get(path).id);
      paths.delete(path);
      return;
    }
    for (const [key, row] of paths) {
      if (key === path || key.startsWith(path + '/')) {
        paths.delete(key);
        ids.delete(row.id);
      }
    }
  }
  const explicit = new Set();
  for (const event of events) {
    const {path, id} = event;
    if (event.removed) {
      remove(path);
      continue;
    }
    const oldPath = ids.get(id);
    if (oldPath && oldPath !== path) {
      const moved = paths.get(oldPath);
      if (moved.folder && event.folder) {
        if (path.startsWith(oldPath + '/')) throw Error('folder cycle');
        // Preserve descendants already delivered at the destination earlier in
        // this batch before sweeping it; the folder move only re-parents
        // children still under the old path.
        const preserved = [...paths.values()].filter(row =>
          row.path.startsWith(path + '/') && explicit.has(row.id));
        const children = [...paths.values()].filter(row => row.path.startsWith(oldPath + '/'));
        remove(oldPath);
        remove(path);
        for (const child of preserved) {
          paths.set(child.path, child);
          ids.set(child.id, child.path);
        }
        for (const child of children) {
          const target = path + child.path.slice(oldPath.length);
          paths.set(target, {...child, path: target});
          ids.set(child.id, target);
        }
      } else {
        remove(oldPath);
      }
    }
    const occupant = paths.get(path);
    if (occupant && (occupant.id !== id || !event.folder || !occupant.folder)) remove(path);
    paths.set(path, event);
    ids.set(id, path);
    explicit.add(id);
  }
  return [...paths.values()];
}

function onedrive(previous, events) {
  const ids = new Map(previous.map(e => [e.id, e]));
  for (const event of events) ids.set(event.id, event); // last occurrence wins
  const paths = new Map();
  function resolve(entry, visiting) {
    if (paths.has(entry.id)) return paths.get(entry.id);
    if (entry.removed) return null;
    if (entry.root) return '';
    if (visiting.has(entry.id)) throw Error('folder cycle');
    visiting.add(entry.id);
    const parent = ids.get(entry.parent);
    if (!parent || !(parent.folder || parent.removed)) throw Error('unresolved parent');
    const base = resolve(parent, visiting);
    const path = base === null ? null : base + '/' + entry.name;
    paths.set(entry.id, path);
    return path;
  }
  const current = [];
  for (const entry of ids.values()) {
    const path = resolve(entry, new Set());
    if (path !== null) current.push({...entry, path});
  }
  return current;
}

export function reconcile(provider, previous, events) {
  return provider === 'dropbox' ? dropbox(previous, events) : onedrive(previous, events);
}
