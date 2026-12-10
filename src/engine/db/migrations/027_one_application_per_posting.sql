DROP INDEX applications_open_posting;
DROP INDEX applications_posting;
CREATE UNIQUE INDEX applications_live_posting ON applications (posting_id) WHERE deleted_at IS NULL;
