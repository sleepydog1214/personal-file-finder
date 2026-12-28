import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {vector} from '@electric-sql/pglite-pgvector';

export async function openCatalog(directory) {
  const db = new PGlite({dataDir: directory, extensions: {vector}});
  try {
    await db.exec(readFileSync(new URL('./001.sql', import.meta.url), 'utf8'));
    await db.exec(readFileSync(new URL('./inventory.sql', import.meta.url), 'utf8'));
    await db.exec(readFileSync(new URL('./incremental.sql', import.meta.url), 'utf8'));
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

// Mock text encoder, not learned weights. The same eight word groups apply to
// queries and descriptions. No relevance labels, file names or IDs as inputs.
const vocabulary = [
  /\b(fruit|produce|apples?|pears?|grapes|oranges?)\b/,
  /\b(bowl|dish)\b/,
  /\b(flowers?|blossoms?|blooms?|roses?)\b/,
  /\b(backyard|back garden|behind (the |a )?house)\b/,
  /\b(tax|income|1040)\b/,
  /\b(return|filing|1040)\b/,
  /\b(inside|in|holding|of|filled|containing)\b/,
  /\b(beside|empty|without|painted|indoor|indoors|instructions|draft|blank|facing|picture|list)\b/,
];

function encode(text) {
  const values = vocabulary.map(re => Number(re.test(text.toLowerCase())));
  // Relationship words alone aren't a searchable subject.
  return values.slice(0, 6).some(Boolean) ? JSON.stringify(values) : null;
}

export function analyze(sample) {
  if (!sample) return {description: null, embedding: null, body: ''};
  const {comment, tags, kind, year, page} = sample;
  const body = [comment, ...tags, kind, year].join(' ');
  return {description: {comment, tags, kind, year, page}, embedding: encode(body), body};
}

// A small transactional replay fixture, not a real cloud change feed.
// The numeric sequence here is NOT a contract for the providers' opaque cursors.
export async function applyPage(db, source, sequence, items, analyzer = analyze) {
  return db.transaction(async tx => {
    await tx.query('INSERT INTO checkpoints(source) VALUES ($1) ON CONFLICT DO NOTHING', [source]);
    const {rows: [state]} = await tx.query(
      'SELECT cursor_no FROM checkpoints WHERE source=$1 FOR UPDATE', [source]);
    if (sequence <= state.cursor_no) return 0;
    if (sequence !== state.cursor_no + 1) throw Error('missing page');
    let changed = 0;
    for (const item of items) {
      if (item.provider !== source) throw Error('wrong source');
      const {rows: [prior]} = await tx.query(
        'SELECT revision FROM files WHERE source=$1 AND remote_id=$2', [source, item.id]);
      if (prior && prior.revision > item.version) continue;
      // PostgreSQL can treat a full filename as one domain token.
      const metadata = item.name.replace(/[^a-z0-9]+/gi, ' ') + ' ' + item.modified;
      if (prior?.revision === item.version) {
        await tx.query(`UPDATE files SET name=$3, metadata=to_tsvector('english',$4)
                        WHERE source=$1 AND remote_id=$2`, [source, item.id, item.name, metadata]);
        continue;
      }
      const {description, embedding, body} = analyzer(item.sample);
      await tx.query(`INSERT INTO files VALUES
        ($1,$2,$3,$4,to_tsvector('english',$5),to_tsvector('english',$6),$7,$8)
        ON CONFLICT(source,remote_id) DO UPDATE SET revision=excluded.revision,
          name=excluded.name, metadata=excluded.metadata, terms=excluded.terms,
          embedding=excluded.embedding, description=excluded.description`,
      [source, item.id, item.version, item.name, metadata, body, embedding, description]);
      changed++;
    }
    await tx.query('UPDATE checkpoints SET cursor_no=$2 WHERE source=$1', [source, sequence]);
    return changed;
  });
}

export async function ingest(db, items) {
  for (const source of new Set(items.map(i => i.provider))) {
    await applyPage(db, source, 1, items.filter(i => i.provider === source));
  }
}

// Compare the same rows with successively more evidence. Use a union of
// single-term searches for partial matches, not a hard phrase filter.
export const modes = ['metadata', 'described', 'hybrid'];

export async function search(db, query, mode, grants = null) {
  if (!modes.includes(mode)) throw Error('unknown mode');
  const words = query.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  if (!words.length) return [];
  const year = words.find(word => /^(19|20)\d\d$/.test(word));
  const wantsReturn = words.some(word => ['1040', 'filing', 'return'].includes(word));
  const vectorQuery = mode === 'hybrid' ? encode(query) : null;
  const matches = mode === 'metadata' ? 'metadata @@ q' : 'metadata @@ q OR terms @@ q';
  const lexical = mode === 'metadata' ? 'ts_rank(metadata, q)' :
    'ts_rank(terms, q) + CASE WHEN terms @@ q THEN 0 ELSE ts_rank(metadata, q) * 0.2 END';
  // Keep the same field boosts in both enriched modes to isolate the
  // effect of rank fusion. Unknown is not the same as contradictory.
  const fact = mode === 'metadata' || !wantsReturn ? '0' : `
    CASE WHEN description->>'kind' = 'return'
      THEN CASE WHEN description->>'year' = $2 THEN 2
                WHEN $2 IS NULL OR description->>'year' IS NULL THEN 1
                ELSE -1 END
      WHEN description->>'kind' = 'other form' THEN -1 ELSE 0 END`;
  const params = [words.join(' | ')];
  if (fact !== '0') params.push(year ?? null);
  if (vectorQuery) params.push(vectorQuery);
  const vector = vectorQuery ? `
    UNION ALL
    SELECT source, remote_id, row_number() OVER (ORDER BY distance, source, remote_id) AS pos
    FROM (
      SELECT source, remote_id, embedding <=> $${params.length}::vector AS distance
      FROM eligible WHERE embedding IS NOT NULL
      ORDER BY distance, source, remote_id LIMIT 100
    ) nearest WHERE distance < 1` : '';
  // Filter both candidate pools before ranking or applying either limit.
  let scope = 'WHERE grant_id IS NULL';  // numeric S0 fixture only
  if (grants !== null) {
    params.push(grants);
    scope = `WHERE grant_id = ANY($${params.length}::uuid[])`;
  }
  // Report actual lexical evidence, not a guessed reason based on file type.
  const reasons = grants === null ? '' : `, metadata @@ q AS location_hit,
    ${mode === 'metadata' ? 'false' : 'terms @@ q'} AS description_hit`;
  const {rows} = await db.query(`
    WITH eligible AS NOT MATERIALIZED (SELECT * FROM searchable ${scope}),
    query AS (SELECT to_tsquery('english', $1) AS q),
    candidates AS (
      SELECT source, remote_id, row_number() OVER (ORDER BY relevance DESC, source, remote_id) AS pos
      FROM (
        SELECT source, remote_id, ${lexical} AS relevance
        FROM eligible, query WHERE ${matches}
        ORDER BY relevance DESC, source, remote_id LIMIT 100
      ) best
      ${vector}
    ), fused AS (
      SELECT source, remote_id, sum(1.0 / (60 + pos)) AS score
      FROM candidates GROUP BY source, remote_id
    )
    SELECT source AS provider, remote_id AS id, name,
           ${mode === 'metadata' ? 'NULL' : 'description'} AS evidence${reasons}
    FROM fused JOIN eligible USING(source, remote_id) CROSS JOIN query
    ORDER BY ${fact === '0' ? '' : fact + ' DESC,'} score DESC, source, remote_id
    LIMIT 5`, params);
  return rows;
}
