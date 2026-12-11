-- jobduck:foreign_keys=off
CREATE TABLE mail_sorts_new (
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  source TEXT NOT NULL CHECK (source IN ('dashboard', 'schedule')),
  host TEXT NOT NULL,
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('sorted', 'no_mail_tool', 'signed_out', 'failed', 'wrong_account')),
  applications INTEGER CHECK (applications IS NULL OR applications >= 0),
  rejections INTEGER CHECK (rejections IS NULL OR rejections >= 0),
  untouched INTEGER CHECK (untouched IS NULL OR untouched >= 0),
  detail TEXT,
  error TEXT
);

INSERT INTO mail_sorts_new (id, started_at, finished_at, source, host, outcome, applications, rejections, untouched, detail, error)
SELECT id, started_at, finished_at, source, host, outcome, applications, rejections, untouched, detail, error
FROM mail_sorts;

DROP TABLE mail_sorts;
ALTER TABLE mail_sorts_new RENAME TO mail_sorts;

CREATE INDEX mail_sorts_started ON mail_sorts (started_at);
