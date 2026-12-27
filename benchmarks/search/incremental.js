// S1 fixture implementation. JS materializes at most one input page and one
// changed-key batch. SQL can still do subtree-sized work on a folder move.
export const batchSize = 512;

export async function stage(tx, provider, source, events) {
  if (!events.length) return;
  if (provider === 'dropbox') {
    await tx.query('SELECT dropbox_page($1,$2::jsonb)', [source, JSON.stringify(events)]);
  } else {
    // Last occurrence wins within a page; later pages overwrite earlier ones.
    const final = new Map(events.map(item => [item.id, item]));
    await tx.query(`INSERT INTO working(source,remote_id,entry)
      SELECT $1, item->>'id', item FROM jsonb_array_elements($2::jsonb) AS item
      ON CONFLICT(source,remote_id) DO UPDATE SET entry=excluded.entry, path=NULL, dirty=true`,
    [source, JSON.stringify([...final.values()])]);
  }
}

// Resolve only at the terminal page: a parent may arrive later, and a child
// may escape a deleted subtree. Walk final edges, never intermediate moves.
async function resolveGraph(tx, source, rebuilding) {
  // A reset starts with an empty working set, so there are no clean
  // descendants to invalidate. On deltas include former folders too.
  if (!rebuilding) await tx.query(`WITH RECURSIVE affected(id) AS (
      SELECT w.remote_id FROM working w LEFT JOIN nodes n USING(source,remote_id)
      WHERE w.source=$1 AND w.dirty AND (w.entry ? 'removed' OR w.entry->>'folder'='true'
        OR n.entry->>'folder'='true')
      UNION
      SELECT w.remote_id FROM working w JOIN affected a ON w.entry->>'parent'=a.id
      WHERE w.source=$1 AND NOT w.dirty
    ) UPDATE working SET dirty=true, path=NULL
      WHERE source=$1 AND NOT dirty AND remote_id IN (SELECT id FROM affected)`, [source]);
  await tx.query("UPDATE working SET path='' WHERE source=$1 AND dirty AND entry ? 'root'", [source]);
  for (;;) {
    const {affectedRows} = await tx.query(`UPDATE working c SET
        path=CASE WHEN p.entry ? 'removed' THEN NULL ELSE p.path || '/' || (c.entry->>'name') END,
        entry=CASE WHEN p.entry ? 'removed' THEN jsonb_build_object('id',c.remote_id,'removed',true)
                   ELSE c.entry END
      FROM working p WHERE c.source=$1 AND p.source=$1 AND c.dirty AND c.path IS NULL
        AND NOT (c.entry ? 'removed') AND c.entry->>'parent'=p.remote_id
        AND (p.entry ? 'removed' OR (p.entry->>'folder'='true' AND p.path IS NOT NULL))`, [source]);
    if (!affectedRows) break;
  }
  const {rows} = await tx.query(`SELECT bool_or(p.remote_id IS NULL OR p.entry->>'folder'='false') AS missing
    FROM working c LEFT JOIN working p ON p.source=c.source AND p.remote_id=c.entry->>'parent'
    WHERE c.source=$1 AND c.dirty AND c.path IS NULL AND NOT (c.entry ? 'removed')
    HAVING count(*) > 0`, [source]);
  if (rows.length) throw Error(rows[0].missing ? 'unresolved parent' : 'folder cycle');
}

export async function finish(tx, provider, source, rebuilding, exclusions, writeBatch) {
  if (provider === 'onedrive') await resolveGraph(tx, source, rebuilding);
  if (rebuilding) {
    // Anything absent from a complete fresh listing is now obsolete.
    await tx.query(`INSERT INTO working(source,remote_id)
      SELECT source,remote_id FROM nodes WHERE source=$1 ON CONFLICT DO NOTHING`, [source]);
  }
  let last = '', changed = 0;
  for (;;) {
    const {rows} = await tx.query(`SELECT w.remote_id, n.entry AS prior,
        CASE WHEN w.path IS NOT NULL THEN w.entry || jsonb_build_object('path',w.path) END AS current
      FROM (SELECT remote_id, entry, path, source FROM working
            WHERE source=$1 AND dirty AND remote_id > $2 ORDER BY remote_id LIMIT $3) w
      LEFT JOIN nodes n USING(source,remote_id) ORDER BY w.remote_id`, [source, last, batchSize]);
    if (!rows.length) break;
    changed += await writeBatch(tx, source, rows.map(r => r.prior).filter(Boolean),
      rows.map(r => r.current).filter(Boolean), exclusions);
    last = rows.at(-1).remote_id;
    if (rows.length < batchSize) break;
  }
  await tx.query('DELETE FROM working WHERE source=$1 AND dirty AND path IS NULL', [source]);
  await tx.query('UPDATE working SET dirty=false, explicit=false WHERE source=$1 AND dirty', [source]);
  return changed;
}
