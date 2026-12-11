UPDATE applications
SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM applications AS newer
    WHERE newer.posting_id = applications.posting_id AND newer.deleted_at IS NULL AND newer.id > applications.id
  );

DROP INDEX applications_open_posting;
DROP INDEX applications_posting;
CREATE UNIQUE INDEX applications_live_posting ON applications (posting_id) WHERE deleted_at IS NULL;
