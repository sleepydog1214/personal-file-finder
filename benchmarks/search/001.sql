-- Disposable S0 schema, not a migration for the live web service.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS checkpoints (
    source text PRIMARY KEY,
    cursor_no integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS files (
    source text REFERENCES checkpoints ON DELETE CASCADE,
    remote_id text NOT NULL,
    revision integer NOT NULL,
    name text NOT NULL,
    metadata tsvector NOT NULL,
    terms tsvector NOT NULL,
    embedding vector(8),
    description jsonb,
    PRIMARY KEY (source, remote_id)
);
CREATE INDEX IF NOT EXISTS files_metadata ON files USING gin(metadata);
CREATE INDEX IF NOT EXISTS files_terms ON files USING gin(terms);
