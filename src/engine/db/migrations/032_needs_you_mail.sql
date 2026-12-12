-- jobduck:foreign_keys=off
CREATE TABLE mail_threads_new (
  thread_id TEXT PRIMARY KEY,
  latest_message_id TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN (
    'applications', 'rejections', 'interviews', 'assessments', 'offers', 'recruiters', 'untouched'
  )),
  reason TEXT CHECK (reason IS NULL OR reason IN (
    'not_job_mail', 'not_certain', 'quote_not_found', 'body_not_read', 'user_last', 'protected_label', 'invalid_answer'
  )),
  body_read INTEGER NOT NULL CHECK (body_read IN (0, 1)),
  sort_id INTEGER REFERENCES mail_sorts(id),
  checked_at TEXT NOT NULL,
  account TEXT,
  application_id INTEGER REFERENCES applications(id) ON DELETE SET NULL,
  event_id INTEGER REFERENCES application_events(id) ON DELETE SET NULL,
  company TEXT,
  handled_at TEXT,
  CHECK (result = 'untouched' OR (body_read = 1 AND reason IS NULL)),
  CHECK (result <> 'untouched' OR reason IS NOT NULL),
  CHECK (result IN ('interviews', 'assessments', 'offers', 'recruiters')
    OR (application_id IS NULL AND event_id IS NULL AND company IS NULL AND handled_at IS NULL))
);

INSERT INTO mail_threads_new (thread_id, latest_message_id, result, reason, body_read, sort_id, checked_at, account)
SELECT thread_id, latest_message_id, result, reason, body_read, sort_id, checked_at, account
FROM mail_threads;

DROP TABLE mail_threads;
ALTER TABLE mail_threads_new RENAME TO mail_threads;

CREATE INDEX mail_threads_sort ON mail_threads (sort_id);
CREATE INDEX mail_threads_needs_you ON mail_threads (handled_at, checked_at);

ALTER TABLE mail_sorts ADD COLUMN interviews INTEGER CHECK (interviews IS NULL OR interviews >= 0);
ALTER TABLE mail_sorts ADD COLUMN assessments INTEGER CHECK (assessments IS NULL OR assessments >= 0);
ALTER TABLE mail_sorts ADD COLUMN offers INTEGER CHECK (offers IS NULL OR offers >= 0);
ALTER TABLE mail_sorts ADD COLUMN recruiters INTEGER CHECK (recruiters IS NULL OR recruiters >= 0);
