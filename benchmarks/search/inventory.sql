-- Disposable S1 extension, applied only in a fixture database.
CREATE TABLE IF NOT EXISTS inventories (
    source text PRIMARY KEY REFERENCES checkpoints ON DELETE CASCADE,
    grant_id uuid NOT NULL,
    epoch integer NOT NULL DEFAULT 1,
    cursor_value text,
    lease uuid,
    deadline bigint,
    retry_at bigint,
    continuations text[] NOT NULL DEFAULT '{}',
    phase text NOT NULL DEFAULT 'initial' CHECK (phase IN ('initial','paging','reset','interrupted','complete')),
    rebuilding boolean NOT NULL DEFAULT true,
    CHECK ((lease IS NULL) = (deadline IS NULL))
);

-- Preserve order across page boundaries, without persisting raw responses.
CREATE TABLE IF NOT EXISTS pending (
    seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source text NOT NULL REFERENCES inventories ON DELETE CASCADE,
    event jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS pending_source ON pending(source, seq);
CREATE SEQUENCE IF NOT EXISTS file_revision AS integer;
CREATE TABLE IF NOT EXISTS nodes (
    source text NOT NULL REFERENCES inventories ON DELETE CASCADE,
    remote_id text NOT NULL,
    entry jsonb NOT NULL,
    PRIMARY KEY (source, remote_id)
);

-- S0 rows have no inventory. S1 changes are invisible until terminal publish.
CREATE OR REPLACE VIEW searchable AS
    SELECT f.*, i.grant_id FROM files f LEFT JOIN inventories i USING(source)
    WHERE i.phase IS NULL OR i.phase = 'complete';
