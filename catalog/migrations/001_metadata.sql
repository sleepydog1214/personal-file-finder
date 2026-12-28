-- S1 candidate, PostgreSQL 16+. Not applied by Flask. Caller owns the transaction.
-- A new connection gets a fresh source ID. Do not keep grants or signed URLs here.
CREATE SCHEMA finder;

CREATE TABLE finder.sources (
    source_id uuid PRIMARY KEY,
    provider text NOT NULL CHECK (provider IN ('dropbox', 'onedrive')),
    account_key text NOT NULL,
    drive_key text NOT NULL,
    state text NOT NULL DEFAULT 'building' CHECK (state IN ('building', 'ready', 'stale')),
    -- Opaque reference to a separately protected checkpoint, never a raw cursor.
    checkpoint_ref uuid,
    UNIQUE (provider, account_key, drive_key),
    CHECK (state <> 'ready' OR checkpoint_ref IS NOT NULL)
);

CREATE TABLE finder.items (
    source_id uuid NOT NULL REFERENCES finder.sources ON DELETE CASCADE,
    remote_id text NOT NULL,
    revision text NOT NULL,
    name text NOT NULL,
    folder text NOT NULL,
    size_bytes bigint CHECK (size_bytes >= 0),
    modified_at timestamptz,
    -- Distinguish a file's subject year from the date it was scanned or edited.
    subject_year smallint CHECK (subject_year BETWEEN 1000 AND 9999),
    description text,
    keywords text NOT NULL DEFAULT '',
    tags text NOT NULL DEFAULT '',
    search_terms tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('simple', name), 'A') ||
        setweight(to_tsvector('simple', coalesce(description, '')), 'B') ||
        setweight(to_tsvector('simple', keywords || ' ' || tags), 'B') ||
        setweight(to_tsvector('simple', folder), 'C')
    ) STORED,
    PRIMARY KEY (source_id, remote_id)
);
CREATE INDEX items_terms ON finder.items USING gin (search_terms);

-- Single-owner pilot. The caller supplies only server-authorized, current source IDs.
-- Ranking is lexical, not an assertion that an AI has seen a file.
CREATE FUNCTION finder.search(allowed uuid[], terms text, wanted_year integer DEFAULT NULL)
RETURNS TABLE (source_id uuid, remote_id text, revision text, score real)
LANGUAGE sql STABLE SECURITY INVOKER AS $$
    SELECT i.source_id, i.remote_id, i.revision, ts_rank_cd(i.search_terms, q)
    FROM finder.items i JOIN finder.sources s USING (source_id)
    CROSS JOIN plainto_tsquery('simple', terms) AS q
    WHERE i.source_id = ANY(allowed) AND s.state = 'ready'
      AND (wanted_year IS NULL OR i.subject_year = wanted_year)
      AND i.search_terms @@ q
    ORDER BY 4 DESC, i.source_id, i.remote_id
    LIMIT 100
$$;
