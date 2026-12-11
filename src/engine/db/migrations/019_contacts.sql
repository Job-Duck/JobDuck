CREATE TABLE contacts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  role TEXT NOT NULL DEFAULT 'other' CHECK (role IN ('recruiter', 'hiring_manager', 'founder', 'employee', 'other')),
  title TEXT,
  company TEXT NOT NULL CHECK (length(trim(company)) > 0),
  application_id INTEGER REFERENCES applications (id) ON DELETE SET NULL,
  profile_url TEXT,
  email TEXT,
  channel TEXT CHECK (channel IS NULL OR channel IN ('linkedin', 'x', 'email')),
  status TEXT NOT NULL DEFAULT 'found' CHECK (status IN (
    'found', 'drafted', 'requested', 'connected', 'replied', 'referred', 'meeting', 'no_reply', 'declined'
  )),
  relevance TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX contacts_profile_url ON contacts (profile_url) WHERE profile_url IS NOT NULL;
CREATE UNIQUE INDEX contacts_email ON contacts (lower(email)) WHERE email IS NOT NULL;
CREATE INDEX contacts_application ON contacts (application_id);
CREATE INDEX contacts_status ON contacts (status);

CREATE TABLE contact_events (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('found', 'drafted', 'sent', 'connected', 'reply', 'status_change', 'note')),
  channel TEXT CHECK (channel IS NULL OR channel IN ('linkedin', 'x', 'email')),
  body TEXT,
  from_status TEXT CHECK (from_status IS NULL OR from_status IN (
    'found', 'drafted', 'requested', 'connected', 'replied', 'referred', 'meeting', 'no_reply', 'declined'
  )),
  to_status TEXT CHECK (to_status IS NULL OR to_status IN (
    'found', 'drafted', 'requested', 'connected', 'replied', 'referred', 'meeting', 'no_reply', 'declined'
  )),
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX contact_events_contact ON contact_events (contact_id, occurred_at);
CREATE INDEX contact_events_kind ON contact_events (kind, occurred_at);
