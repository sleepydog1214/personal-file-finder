-- Synthetic rows only. Exercise the same contract on native PostgreSQL and PGlite.
BEGIN;
INSERT INTO finder.sources (source_id, provider, account_key, drive_key) VALUES
    ('00000000-0000-4000-8000-000000000001', 'dropbox', 'sample', 'root'),
    ('00000000-0000-4000-8000-000000000002', 'onedrive', 'sample', 'root');

INSERT INTO finder.items
    (source_id, remote_id, revision, name, folder, description, keywords, tags, subject_year)
VALUES
    ('00000000-0000-4000-8000-000000000001','same','v1','pic.jpg','/Example',
     'A bowl of fruit on a kitchen table','pears apples','still life',NULL),
    ('00000000-0000-4000-8000-000000000002','same','v1','photo.jpg','/Example',
     'Garden in a backyard','flowers','outdoors',NULL),
    ('00000000-0000-4000-8000-000000000001','paper','v1','scan.pdf','/Example',
     'Income tax return','filing','federal',2023),
    ('00000000-0000-4000-8000-000000000002','paper','v1','scan.pdf','/Example',
     'Income tax return','filing','federal',2022);
UPDATE finder.sources SET state = 'ready', checkpoint_ref = '00000000-0000-4000-8000-000000000003'
    WHERE provider = 'dropbox';
COMMIT;

DO $test$
DECLARE
    dbx uuid := '00000000-0000-4000-8000-000000000001';
    ms uuid := '00000000-0000-4000-8000-000000000002';
    both_drives uuid[] := ARRAY[dbx, ms];
BEGIN
    IF (SELECT count(*) FROM finder.search(both_drives, 'bowl of fruit')) <> 1 OR
       EXISTS (SELECT FROM finder.search(ARRAY[ms], 'apples')) OR
       EXISTS (SELECT FROM finder.search(both_drives, 'flowers backyard')) THEN
        RAISE EXCEPTION 'source scope or unfinished inventory';
    END IF;
    UPDATE finder.sources SET state = 'ready', checkpoint_ref = gen_random_uuid() WHERE source_id = ms;
    IF (SELECT count(*) FROM finder.search(both_drives, 'Flowers backyard')) <> 1 OR
       (SELECT count(*) FROM finder.search(both_drives, 'tax return')) <> 2 OR
       (SELECT count(*) FROM finder.search(both_drives, 'tax return', 2023) WHERE source_id = dbx) <> 1 OR
       EXISTS (SELECT FROM finder.search(both_drives, 'tax return', 2023) WHERE source_id = ms) OR
       EXISTS (SELECT FROM finder.search(ARRAY[]::uuid[], 'tax return')) THEN
        RAISE EXCEPTION 'wrong source, evidence or subject year';
    END IF;

    BEGIN
        DELETE FROM finder.items WHERE source_id = dbx;
        UPDATE finder.sources SET checkpoint_ref = NULL WHERE source_id = dbx;
        RAISE EXCEPTION 'ready cannot lack a checkpoint';
    EXCEPTION WHEN check_violation THEN
        NULL; -- The failed update must also undo the deletion.
    END;
    IF (SELECT count(*) FROM finder.search(ARRAY[dbx], 'apples')) <> 1 THEN
        RAISE EXCEPTION 'failed batch lost earlier results';
    END IF;
    UPDATE finder.sources SET state = 'stale' WHERE source_id = ms;
    IF EXISTS (SELECT FROM finder.search(both_drives, 'outdoors')) THEN
        RAISE EXCEPTION 'stale data visible';
    END IF;
    DELETE FROM finder.sources WHERE source_id = dbx;
    IF EXISTS (SELECT FROM finder.items WHERE source_id = dbx) OR
       (SELECT count(*) FROM finder.items WHERE source_id = ms) <> 2 THEN
        RAISE EXCEPTION 'purge isolated incorrectly';
    END IF;
END
$test$;
