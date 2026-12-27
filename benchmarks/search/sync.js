// S1: fixture-only. A new grant is required after purge, even for the same drive.
import {randomUUID} from 'node:crypto';
import {analyze, search} from './catalog.js';
import {decode, sourceKey} from './providers.js';
import {reconcile} from './reconcile.js';

export async function connect(db, identity) {
  const source = sourceKey(identity);
  const grant = randomUUID();
  await db.transaction(async tx => {
    await tx.query('INSERT INTO checkpoints(source) VALUES ($1)', [source]);
    await tx.query('INSERT INTO inventories(source,grant_id) VALUES ($1,$2)', [source, grant]);
  });
  return {...identity, grant};
}

export async function disconnect(db, handle) {
  await db.query(`DELETE FROM checkpoints WHERE source=$1 AND EXISTS (
      SELECT FROM inventories WHERE source=$1 AND grant_id=$2)`, [sourceKey(handle), handle.grant]);
}

// Each lease covers a single simulated read. A stale worker cannot publish
// after release, expiry, cursor reset, disconnect or reconnect.
export async function claim(db, handle, now = Date.now()) {
  const lease = randomUUID();
  const {rows: [row]} = await db.query(`UPDATE inventories
    SET lease=$3, deadline=$4 WHERE source=$1 AND grant_id=$2
    AND (lease IS NULL OR deadline <= $5) AND (retry_at IS NULL OR retry_at <= $5) RETURNING cursor_value, epoch`,
  [sourceKey(handle), handle.grant, lease, now + 30_000, now]);
  if (!row) throw Error('source unavailable');
  return {...handle, lease, epoch: row.epoch, cursor: row.cursor_value};
}

async function check(tx, ticket, now) {
  const {rows: [row]} = await tx.query(`SELECT rebuilding, continuations FROM inventories
    WHERE source=$1 AND grant_id=$2 AND lease=$3 AND deadline>$4 AND epoch=$5
    AND cursor_value IS NOT DISTINCT FROM $6 FOR UPDATE`,
  [sourceKey(ticket), ticket.grant, ticket.lease, now, ticket.epoch, ticket.cursor]);
  if (!row) throw Error('stale page');
  return row;
}

export async function reset(db, ticket, now = Date.now()) {
  return db.transaction(async tx => {
    await check(tx, ticket, now);
    const source = sourceKey(ticket);
    await tx.query('DELETE FROM pending WHERE source=$1', [source]);
    await tx.query(`UPDATE inventories SET phase='reset', epoch=epoch+1, rebuilding=true,
      cursor_value=NULL, lease=NULL, deadline=NULL, retry_at=NULL, continuations='{}' WHERE source=$1`, [source]);
  });
}

// Synthetic 429 or transport interruption. No waiting loop or real retries.
export async function defer(db, ticket, retryMs, now = Date.now()) {
  if (!Number.isSafeInteger(retryMs) || retryMs < 0) throw Error('invalid delay');
  return db.transaction(async tx => {
    await check(tx, ticket, now);
    await tx.query(`UPDATE inventories SET phase='interrupted', lease=NULL, deadline=NULL,
      retry_at=$2 WHERE source=$1`, [sourceKey(ticket), now + retryMs]);
  });
}

// Batch writes keep the fixture runner small. Each terminal page rebuilds the
// source tree in memory; this deliberately trades scale for a simple oracle.
async function publish(tx, provider, source, rebuilding) {
  const {rows: changes} = await tx.query(
    'SELECT event FROM pending WHERE source=$1 ORDER BY seq', [source]);
  if (!changes.length && !rebuilding) return 0;
  const {rows: before} = await tx.query(
    'SELECT entry FROM nodes WHERE source=$1', [source]);
  const previous = before.map(row => row.entry);
  const current = reconcile(provider, rebuilding ? [] : previous, changes.map(row => row.event));
  const byId = new Map(previous.map(item => [item.id, item]));
  const updates = current.filter(item => {
    const old = byId.get(item.id);
    return !old || old.name !== item.name || old.path !== item.path ||
      old.stamp !== item.stamp || old.parent !== item.parent || old.folder !== item.folder;
  });
  const removed = new Set(byId.keys());
  for (const item of current) removed.delete(item.id);
  const changed = updates.filter(item => !item.folder && byId.get(item.id)?.stamp !== item.stamp);
  const edits = changed.filter(item => byId.has(item.id));
  if (removed.size) {
    await tx.query('DELETE FROM nodes WHERE source=$1 AND remote_id=ANY($2::text[])',
      [source, [...removed]]);
  }
  if (updates.length) {
    await tx.query(`INSERT INTO nodes
      SELECT $1, entry->>'id', entry FROM jsonb_array_elements($2::jsonb) AS entry
      ON CONFLICT(source, remote_id) DO UPDATE SET entry=excluded.entry`,
    [source, JSON.stringify(updates)]);
  }
  const converted = updates.filter(e => e.folder && byId.has(e.id) && !byId.get(e.id).folder);
  const obsolete = [...removed, ...converted.map(e => e.id)];
  if (obsolete.length) {
    await tx.query('DELETE FROM files WHERE source=$1 AND remote_id=ANY($2::text[])', [source, obsolete]);
  }
  // Retain existing mock evidence for metadata-only changes. Replacing a
  // version clears every content field even when no new annotation exists.
  if (updates.length) {
    await tx.query(`INSERT INTO files(source,remote_id,revision,name,metadata,terms)
      SELECT source, remote_id, nextval('file_revision'), entry->>'name',
        to_tsvector('english', regexp_replace(entry->>'path','[^a-zA-Z0-9]+',' ','g')), ''::tsvector
      FROM nodes WHERE source=$1 AND remote_id=ANY($2::text[]) AND NOT (entry->>'folder')::boolean
      ON CONFLICT(source, remote_id) DO UPDATE SET
        name=excluded.name, metadata=excluded.metadata`, [source, updates.map(e => e.id)]);
  }
  if (edits.length) {
    await tx.query(`UPDATE files SET revision=nextval('file_revision'), terms=''::tsvector,
        description=NULL, embedding=NULL
      WHERE source=$1 AND remote_id=ANY($2::text[])`, [source, edits.map(e => e.id)]);
  }
  await tx.query('DELETE FROM pending WHERE source=$1', [source]);
  return changed.length;
}

export async function commitPage(db, ticket, page, now = Date.now()) {
  const {events, more, cursor} = decode(ticket, page);
  const source = sourceKey(ticket);
  return db.transaction(async tx => {
    const {rebuilding, continuations} = await check(tx, ticket, now);
    const seen = [...continuations];
    if (ticket.cursor !== null && !seen.includes(ticket.cursor)) seen.push(ticket.cursor);
    if (more && (cursor === ticket.cursor || seen.includes(cursor))) {
      throw Error('non-advancing checkpoint');
    }
    await tx.query(`INSERT INTO pending(source,event)
      SELECT $1, event FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS p(event, ord)
      ORDER BY ord`, [source, JSON.stringify(events)]);
    const changed = more ? 0 : await publish(tx, ticket.provider, source, rebuilding);
    await tx.query(`UPDATE inventories SET phase=$2, cursor_value=$3, rebuilding=$4,
      lease=NULL, deadline=NULL, retry_at=NULL, continuations=$5
      WHERE source=$1`, [source, more ? 'paging' : 'complete',
      cursor, more && rebuilding, more ? [...seen, cursor] : []]);
    return {complete: !more, changed};
  });
}

// Coverage is explicit and independent. Never return checkpoint URLs or leases.
export async function find(db, handles, query, mode = 'hybrid') {
  return db.transaction(async tx => {
    const ready = [], coverage = [], locations = new Map();
    for (const [index, handle] of handles.entries()) {
      const source = sourceKey(handle);
      const {rows: [state]} = await tx.query(
        'SELECT phase FROM inventories WHERE source=$1 AND grant_id=$2 FOR SHARE',
        [source, handle.grant]);
      coverage.push({provider: handle.provider, phase: state?.phase ?? 'disconnected'});
      if (state?.phase === 'complete') {
        ready.push(handle.grant);
        locations.set(source, {provider: handle.provider, sourceIndex: index});
      }
    }
    const results = ready.length ? await search(tx, query, mode, ready) : [];
    // The S0 scorer calls its source column "provider". Map it back to the
    // coverage position; do not expose the serialized account/drive tuple.
    const rows = [];
    for (const {provider: source, ...hit} of results) {
      const {rows: [item]} = await tx.query(
        "SELECT entry->>'path' AS path FROM nodes WHERE source=$1 AND remote_id=$2", [source, hit.id]);
      rows.push({...hit, ...locations.get(source), path: item.path});
    }
    return {coverage, rows};
  });
}

// Synthetic stand-in for returning analysis work. Test both content version
// and grant at publication; an old result must not revive a removed version.
export async function annotate(db, handle, id, revision, sample) {
  const {description, embedding, body} = analyze(sample);
  const {affectedRows} = await db.query(`UPDATE files f
    SET description=$5, embedding=$6, terms=to_tsvector('english',$7)
    FROM inventories i WHERE f.source=i.source AND i.source=$1 AND i.grant_id=$2
      AND i.phase='complete' AND f.remote_id=$3 AND f.revision=$4`,
  [sourceKey(handle), handle.grant, id, revision, description, embedding, body]);
  return affectedRows === 1;
}
