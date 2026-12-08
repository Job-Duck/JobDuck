-- jobduck:foreign_keys=off
CREATE TABLE postings_new (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('freehire', 'manual', 'agent')),
  source_id TEXT,
  url TEXT,
  url_key TEXT UNIQUE,
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  location TEXT,
  country TEXT,
  state TEXT,
  city TEXT,
  work_mode TEXT,
  job_type TEXT,
  posted_at TEXT,
  pay_min REAL,
  pay_max REAL,
  pay_period TEXT,
  currency TEXT,
  description TEXT,
  raw TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  seniority TEXT,
  education_level TEXT,
  min_experience_years REAL CHECK (min_experience_years IS NULL OR min_experience_years >= 0),
  closed_at TEXT,
  summary TEXT,
  skills TEXT CHECK (skills IS NULL OR (json_valid(skills) AND json_type(skills) = 'array')),
  requirements TEXT CHECK (requirements IS NULL OR (json_valid(requirements) AND json_type(requirements) = 'array')),
  requires_clearance INTEGER CHECK (requires_clearance IS NULL OR requires_clearance IN (0, 1)),
  pay_stated INTEGER CHECK (pay_stated IS NULL OR pay_stated IN (0, 1)),
  field_sources TEXT CHECK (field_sources IS NULL OR (json_valid(field_sources) AND json_type(field_sources) = 'object')),
  resolved_at TEXT,
  CHECK ((url IS NULL) = (url_key IS NULL))
);

INSERT INTO postings_new (
  id, source, source_id, url, url_key, title, company, location, country, state, city, work_mode, job_type,
  posted_at, pay_min, pay_max, pay_period, currency, description, raw, created_at, updated_at,
  seniority, education_level, min_experience_years, closed_at, summary, skills, requirements,
  requires_clearance, pay_stated, field_sources, resolved_at
)
SELECT
  id, source, source_id, url, url_key, title, company, location, country, state, city, work_mode, job_type,
  posted_at, pay_min, pay_max, pay_period, currency, description, raw, created_at, updated_at,
  seniority, education_level, min_experience_years, closed_at, summary, skills, requirements,
  requires_clearance, pay_stated, field_sources, resolved_at
FROM postings;

DROP TABLE postings;
ALTER TABLE postings_new RENAME TO postings;

CREATE TABLE application_documents (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('job_description')),
  path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  added_at TEXT NOT NULL,
  UNIQUE (application_id, kind)
);
