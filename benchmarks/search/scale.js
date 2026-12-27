// Optional, local scale smoke. Repeatable SQL workload, not a Render estimate.
import {performance} from 'node:perf_hooks';
import {fixtures, key} from './corpus.js';
import {ingest, openCatalog, search} from './catalog.js';

const {items, cases} = fixtures();
const start = performance.now();
const db = await openCatalog();
try {
  const startup = performance.now() - start;
  await ingest(db, items);
  for (const total of [10_000, 100_000]) {
    // Mix partial keyword matches with unrelated images. Use bulk SQL, not
    // thousands of JS crossings, to measure the database in isolation.
    const before = performance.now();
    const added = await db.query(`
      INSERT INTO files
      SELECT CASE WHEN n%2=0 THEN 'dropbox' ELSE 'onedrive' END,
        'extra-' || n, 1, 'image_' || n || '.jpg',
        to_tsvector('english','image ' || n || ' jpg 2024'),
        to_tsvector('english', caption), embedding::vector,
        jsonb_build_object('kind', 'photo', 'comment', caption)
      FROM generate_series((SELECT count(*)::int FROM files)+1, $1::int) AS n
      JOIN (VALUES
        (0, 'cloudy sky', '[0,0,0,0,0,0,0,0]'),
        (1, 'fruit tree', '[1,0,0,0,0,0,0,0]'),
        (2, 'vacation home', '[0,0,0,0,0,0,0,0]'),
        (3, 'flowers indoors', '[0,0,1,0,0,0,0,1]'),
        (4, 'empty bowl', '[0,1,0,0,0,0,0,1]')
      ) AS extras(bucket, caption, embedding) ON bucket=n%5`, [total]);
    const elapsed = performance.now() - before;
    await db.exec('ANALYZE files');
    const times = [];
    let anchorHits = 0;
    for (let i = 0; i < 31; i++) {
      const {queries, expected} = cases[i % cases.length];
      const t = performance.now();
      const variant = Math.floor(i / cases.length) % queries.length;
      const results = await search(db, queries[variant], 'hybrid');
      times.push(performance.now() - t);
      if (i < cases.length && results.some(row => expected.has(key(row)))) anchorHits++;
    }
    const first = times.shift();
    times.sort((a, b) => a - b);
    const {rows: [sizes]} = await db.query(`
      SELECT count(*)::int AS rows, pg_total_relation_size('files')::int AS bytes,
             pg_indexes_size('files')::int AS index_bytes FROM files`);
    console.log({...sizes, anchorHits, startup_ms: Math.round(startup),
      bulk_rows_per_sec: Math.round(added.affectedRows * 1000 / elapsed),
      first_ms: Math.round(first), warm_p95_ms: Math.round(times[Math.ceil(0.95 * times.length) - 1]),
      peak_process_KiB: process.resourceUsage().maxRSS});
  }
} finally {
  await db.close();
}
