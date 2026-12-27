import {fixtures, key} from './corpus.js';
import {ingest, modes, openCatalog, search} from './catalog.js';

export async function evaluate(db, cases) {
  const scores = [];
  for (const [index, {queries, expected, evaluation}] of cases.entries()) {
    for (const [variant, query] of [...queries, ...evaluation].entries()) {
      for (const mode of modes) {
        const results = await search(db, query, mode);
        const ids = results.map(key);
        const relevant = new Set(ids.filter(id => expected.has(id)));
        scores.push({family: index + 1, variant, split: variant === 0 ? 'anchor' :
          variant < queries.length ? 'dev' : 'evaluation', mode, hits: relevant.size,
          precision: relevant.size / 5, first: ids.findIndex(id => expected.has(id)) + 1});
      }
    }
  }
  return scores;
}

async function main() {
  const {items, cases} = fixtures();
  const db = await openCatalog();
  try {
    await ingest(db, items);
    const scores = await evaluate(db, cases);
    console.table(scores);
    for (const mode of modes) {
      const variants = scores.filter(s => s.mode === mode && s.split === 'evaluation');
      const correct = variants.reduce((sum, s) => sum + s.hits, 0);
      console.log(mode, correct, '/', variants.length * 5, 'evaluation hits');
    }
  } finally {
    await db.close();
  }
}

if (import.meta.main) await main();
