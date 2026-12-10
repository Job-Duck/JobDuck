CREATE TABLE mail_sorts (
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  source TEXT NOT NULL CHECK (source IN ('dashboard', 'schedule')),
  host TEXT NOT NULL,
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('sorted', 'no_mail_tool', 'signed_out', 'failed')),
  applications INTEGER CHECK (applications IS NULL OR applications >= 0),
  rejections INTEGER CHECK (rejections IS NULL OR rejections >= 0),
  untouched INTEGER CHECK (untouched IS NULL OR untouched >= 0),
  detail TEXT,
  error TEXT
);

CREATE INDEX mail_sorts_started ON mail_sorts (started_at);
