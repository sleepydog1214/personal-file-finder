-- Disposable S1 experiment. The working index, dirty set and token history
-- live in Postgres; a worker never has to fetch a source-sized JS array.
ALTER TABLE inventories ADD COLUMN IF NOT EXISTS runner text NOT NULL DEFAULT 'oracle'
    CHECK (runner IN ('oracle', 'incremental'));
ALTER TABLE inventories ADD COLUMN IF NOT EXISTS exclusions text[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS seen_pages (
    source text REFERENCES inventories ON DELETE CASCADE,
    token text NOT NULL,
    PRIMARY KEY (source, token)
);

-- A private, resumable working tree. Nodes/files are still the last published
-- snapshot. A null entry is a Dropbox tombstone, not an unknown Graph parent.
CREATE TABLE IF NOT EXISTS working (
    source text REFERENCES inventories ON DELETE CASCADE,
    remote_id text NOT NULL,
    entry jsonb,
    path text COLLATE "C",
    dirty boolean NOT NULL DEFAULT true,
    explicit boolean NOT NULL DEFAULT true,
    PRIMARY KEY (source, remote_id)
);
CREATE INDEX IF NOT EXISTS working_parent ON working(source, (entry->>'parent'));
CREATE INDEX IF NOT EXISTS working_path ON working(source, path);
CREATE INDEX IF NOT EXISTS working_dirty ON working(source, remote_id) WHERE dirty;

-- Exact slash-bounded range under C collation: '/' is immediately before '0'.
-- Keep normalized Dropbox paths in one column until the terminal page.
CREATE OR REPLACE FUNCTION dropbox_page(src text, events jsonb) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    e jsonb;
    prior working%ROWTYPE;
    dest text;
    moving boolean;
BEGIN
    FOR e IN SELECT value FROM jsonb_array_elements(events) LOOP
        dest := e->>'path';
        IF e ? 'removed' THEN
            UPDATE working SET path=NULL, entry=NULL, dirty=true WHERE source=src
              AND (path=dest OR (path >= dest || '/' AND path < dest || '0'));
            CONTINUE;
        END IF;
        SELECT * INTO prior FROM working WHERE source=src AND remote_id=e->>'id';
        moving := prior.path IS NOT NULL AND prior.path <> dest
            AND (prior.entry->>'folder')::boolean AND (e->>'folder')::boolean;
        IF moving AND starts_with(dest, prior.path || '/') THEN
            RAISE EXCEPTION 'folder cycle';
        END IF;
        IF moving THEN
            -- Keep children already delivered at the new location, even
            -- when they appeared on a previous page of this same feed.
            UPDATE working SET path=NULL, entry=NULL, dirty=true WHERE source=src
              AND (path=dest OR (path >= dest || '/' AND path < dest || '0' AND NOT explicit
                AND NOT (path >= prior.path || '/' AND path < prior.path || '0')));
            -- A moved child takes precedence over a different explicit ID
            -- already occupying the same target path.
            UPDATE working target SET path=NULL, entry=NULL, dirty=true
              FROM working child WHERE target.source=src AND child.source=src
                AND child.path >= prior.path || '/' AND child.path < prior.path || '0'
                AND target.path=dest || substr(child.path, length(prior.path)+1);
            UPDATE working SET path=dest || substr(path, length(prior.path)+1), dirty=true
              WHERE source=src AND path >= prior.path || '/' AND path < prior.path || '0';
        ELSE
            IF prior.path IS NOT NULL AND prior.path <> dest AND (prior.entry->>'folder')::boolean THEN
                UPDATE working SET path=NULL, entry=NULL, dirty=true
                  WHERE source=src AND path >= prior.path || '/' AND path < prior.path || '0';
            END IF;
            IF EXISTS (SELECT FROM working WHERE source=src AND path=dest
                    AND (remote_id<>e->>'id' OR NOT (entry->>'folder')::boolean OR NOT (e->>'folder')::boolean)) THEN
                UPDATE working SET path=NULL, entry=NULL, dirty=true WHERE source=src
                  AND (path=dest OR (path >= dest || '/' AND path < dest || '0'));
            END IF;
        END IF;
        INSERT INTO working(source,remote_id,entry,path) VALUES(src,e->>'id',e-'path',dest)
        ON CONFLICT(source,remote_id) DO UPDATE
          SET entry=excluded.entry, path=excluded.path, dirty=true, explicit=true;
    END LOOP;
END $$;
