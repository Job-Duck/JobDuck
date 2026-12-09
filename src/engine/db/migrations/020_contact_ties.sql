-- jobduck:foreign_keys=off
CREATE TABLE contacts_new (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  role TEXT NOT NULL DEFAULT 'other' CHECK (role IN ('recruiter', 'hiring_manager', 'founder', 'employee', 'referrer', 'other')),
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
  updated_at TEXT NOT NULL,
  degree INTEGER CHECK (degree IS NULL OR degree IN (1, 2, 3)),
  department TEXT,
  team TEXT
);

INSERT INTO contacts_new (
  id, name, role, title, company, application_id, profile_url, email, channel, status, relevance, created_at, updated_at
)
SELECT id, name, role, title, company, application_id, profile_url, email, channel, status, relevance, created_at, updated_at
FROM contacts;

DROP TABLE contacts;
ALTER TABLE contacts_new RENAME TO contacts;

CREATE UNIQUE INDEX contacts_profile_url ON contacts (profile_url) WHERE profile_url IS NOT NULL;
CREATE UNIQUE INDEX contacts_email ON contacts (lower(email)) WHERE email IS NOT NULL;
CREATE INDEX contacts_application ON contacts (application_id);
CREATE INDEX contacts_status ON contacts (status);

CREATE TABLE contact_ties (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('known', 'mutual', 'alumni_school', 'alumni_employer', 'recent_post')),
  evidence TEXT NOT NULL CHECK (length(trim(evidence)) > 0),
  via TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX contact_ties_unique ON contact_ties (contact_id, kind, coalesce(via, ''));
