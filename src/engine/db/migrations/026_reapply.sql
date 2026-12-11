ALTER TABLE applications ADD COLUMN reapplied_from INTEGER REFERENCES applications (id);

DROP INDEX applications_live_posting;
CREATE UNIQUE INDEX applications_open_posting ON applications (posting_id)
WHERE deleted_at IS NULL AND status NOT IN ('accepted', 'deny_by_employer', 'deny_by_candidate', 'no_response');
CREATE INDEX applications_posting ON applications (posting_id);
