import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

test('candidate migration rolls back, reapplies and passes the PostgreSQL contract', async () => {
  const sql = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  const migration = sql('../../catalog/migrations/001_metadata.sql');
  const db = new PGlite();
  try {
    await db.exec('BEGIN');
    await db.exec(migration);
    await db.exec('ROLLBACK');
    const {rows} = await db.query("SELECT to_regnamespace('finder') IS NULL AS absent");
    assert.equal(rows[0].absent, true);
    await db.exec('BEGIN');
    await db.exec(migration);
    await db.exec('COMMIT');
    await db.exec(sql('../postgres/contract.sql'));
  } finally {
    await db.close();
  }
});
