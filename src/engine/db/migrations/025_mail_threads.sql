CREATE TABLE mail_threads (
  thread_id TEXT PRIMARY KEY,
  latest_message_id TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('applications', 'rejections', 'untouched')),
  reason TEXT CHECK (reason IS NULL OR reason IN (
    'not_job_mail', 'not_certain', 'quote_not_found', 'body_not_read', 'user_last', 'protected_label', 'invalid_answer'
  )),
  body_read INTEGER NOT NULL CHECK (body_read IN (0, 1)),
  sort_id INTEGER REFERENCES mail_sorts(id),
  checked_at TEXT NOT NULL,
  CHECK (result = 'untouched' OR (body_read = 1 AND reason IS NULL)),
  CHECK (result <> 'untouched' OR reason IS NOT NULL)
);

CREATE INDEX mail_threads_sort ON mail_threads (sort_id);
