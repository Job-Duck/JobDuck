-- jobduck:foreign_keys=off
CREATE TABLE profile_block_versions (
  id INTEGER PRIMARY KEY,
  block TEXT NOT NULL CHECK (block IN ('contact', 'summary', 'education', 'skills', 'experience')),
  version INTEGER NOT NULL CHECK (version >= 1),
  content TEXT NOT NULL CHECK (json_valid(content) AND json_type(content) = 'object'),
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (block, version)
);

CREATE TRIGGER profile_block_versions_no_update BEFORE UPDATE ON profile_block_versions
BEGIN SELECT RAISE(ABORT, 'profile block versions are append-only'); END;
CREATE TRIGGER profile_block_versions_no_delete BEFORE DELETE ON profile_block_versions
BEGIN SELECT RAISE(ABORT, 'profile block versions are append-only'); END;

CREATE TABLE profile_fact_revisions (
  id INTEGER PRIMARY KEY,
  fact_id INTEGER NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  company TEXT,
  role TEXT,
  project TEXT NOT NULL,
  category TEXT NOT NULL,
  action TEXT NOT NULL,
  outcome TEXT,
  metrics TEXT,
  skills TEXT CHECK (skills IS NULL OR (json_valid(skills) AND json_type(skills) = 'array')),
  tools TEXT CHECK (tools IS NULL OR (json_valid(tools) AND json_type(tools) = 'array')),
  basis TEXT NOT NULL,
  confidence TEXT,
  rationale TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (fact_id, revision)
);

CREATE TRIGGER profile_fact_revisions_no_update BEFORE UPDATE ON profile_fact_revisions
BEGIN SELECT RAISE(ABORT, 'profile fact revisions are append-only'); END;
CREATE TRIGGER profile_fact_revisions_no_delete BEFORE DELETE ON profile_fact_revisions
BEGIN SELECT RAISE(ABORT, 'profile fact revisions are append-only'); END;

INSERT INTO profile_fact_revisions (
  fact_id, revision, company, role, project, category, action, outcome, metrics, skills, tools, basis, confidence,
  rationale, created_at
)
SELECT id, 1, company, role, project, category, action, outcome, metrics, skills, tools, basis, confidence, rationale,
  updated_at
FROM profile_facts
ORDER BY id;

CREATE TABLE cvs (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('original', 'tailored', 'backfilled')),
  posting_id INTEGER REFERENCES postings (id),
  parent_id INTEGER REFERENCES cvs (id),
  label TEXT,
  file_path TEXT,
  file_sha256 TEXT,
  created_at TEXT NOT NULL,
  CHECK ((file_path IS NULL) = (file_sha256 IS NULL))
);

CREATE TRIGGER cvs_no_update BEFORE UPDATE ON cvs
BEGIN SELECT RAISE(ABORT, 'a CV never changes once saved; create a new one'); END;
CREATE TRIGGER cvs_no_delete BEFORE DELETE ON cvs
BEGIN SELECT RAISE(ABORT, 'a CV never changes once saved; create a new one'); END;

CREATE TABLE cv_seals (
  cv_id INTEGER PRIMARY KEY REFERENCES cvs (id),
  sealed_at TEXT NOT NULL
);

CREATE TRIGGER cv_seals_no_update BEFORE UPDATE ON cv_seals
BEGIN SELECT RAISE(ABORT, 'a sealed CV stays sealed'); END;
CREATE TRIGGER cv_seals_no_delete BEFORE DELETE ON cv_seals
BEGIN SELECT RAISE(ABORT, 'a sealed CV stays sealed'); END;

CREATE TABLE cv_parts (
  cv_id INTEGER NOT NULL REFERENCES cvs (id),
  position INTEGER NOT NULL CHECK (position >= 1),
  block TEXT NOT NULL CHECK (block IN ('contact', 'summary', 'education', 'skills', 'experience')),
  block_version INTEGER,
  fact_revision_id INTEGER REFERENCES profile_fact_revisions (id),
  PRIMARY KEY (cv_id, position),
  FOREIGN KEY (block, block_version) REFERENCES profile_block_versions (block, version),
  CHECK ((block_version IS NULL) <> (fact_revision_id IS NULL)),
  CHECK (fact_revision_id IS NULL OR block = 'experience')
);

CREATE TRIGGER cv_parts_only_while_unsealed BEFORE INSERT ON cv_parts
WHEN EXISTS (SELECT 1 FROM cv_seals WHERE cv_id = NEW.cv_id)
BEGIN SELECT RAISE(ABORT, 'a CV never changes once saved; create a new one'); END;
CREATE TRIGGER cv_parts_no_update BEFORE UPDATE ON cv_parts
BEGIN SELECT RAISE(ABORT, 'a CV never changes once saved; create a new one'); END;
CREATE TRIGGER cv_parts_no_delete BEFORE DELETE ON cv_parts
BEGIN SELECT RAISE(ABORT, 'a CV never changes once saved; create a new one'); END;

INSERT INTO cvs (id, kind, label, created_at)
SELECT 1, 'backfilled', 'Backfilled from the profile', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE EXISTS (SELECT 1 FROM applications);

CREATE TABLE applications_new (
  id INTEGER PRIMARY KEY,
  posting_id INTEGER NOT NULL REFERENCES postings (id),
  status TEXT NOT NULL CHECK (status IN (
    'saved', 'pending', 'applied', 'interviewing', 'offered',
    'accepted', 'deny_by_employer', 'deny_by_candidate', 'no_response'
  )),
  pending_reason TEXT,
  applied_at TEXT,
  closed_at TEXT,
  closed_by TEXT,
  note TEXT,
  extracted TEXT CHECK (extracted IS NULL OR json_valid(extracted)),
  title_override TEXT,
  company_override TEXT,
  location_override TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  salary_min INTEGER CHECK (salary_min IS NULL OR salary_min >= 0),
  salary_max INTEGER CHECK (salary_max IS NULL OR salary_max >= 0),
  salary_offered INTEGER CHECK (salary_offered IS NULL OR salary_offered >= 0),
  rsu INTEGER CHECK (rsu IS NULL OR rsu >= 0),
  options INTEGER CHECK (options IS NULL OR options >= 0),
  bonus INTEGER CHECK (bonus IS NULL OR bonus >= 0),
  sign_on INTEGER CHECK (sign_on IS NULL OR sign_on >= 0),
  relocation_fee INTEGER CHECK (relocation_fee IS NULL OR relocation_fee >= 0),
  currency TEXT CHECK (currency IS NULL OR length(currency) = 3),
  country_override TEXT CHECK (country_override IS NULL OR country_override GLOB '[A-Z][A-Z]'),
  state_override TEXT,
  city_override TEXT,
  match_score INTEGER CHECK (match_score IS NULL OR (match_score >= 0 AND match_score <= 100)),
  salary_asked INTEGER CHECK (salary_asked IS NULL OR salary_asked >= 0),
  salary_asked_currency TEXT,
  cv_id INTEGER NOT NULL REFERENCES cvs (id),
  applied_via TEXT,
  approval TEXT,
  approved_at TEXT,
  confirmation_url TEXT,
  confirmation_ref TEXT,
  CHECK (status <> 'pending' OR pending_reason IS NOT NULL)
);

INSERT INTO applications_new (
  id, posting_id, status, pending_reason, applied_at, closed_at, closed_by, note, extracted, title_override,
  company_override, location_override, created_at, updated_at, deleted_at, salary_min, salary_max, salary_offered, rsu,
  options, bonus, sign_on, relocation_fee, currency, country_override, state_override, city_override, match_score,
  salary_asked, salary_asked_currency, cv_id
)
SELECT
  id, posting_id, status, pending_reason, applied_at, closed_at, closed_by, note, extracted, title_override,
  company_override, location_override, created_at, updated_at, deleted_at, salary_min, salary_max, salary_offered, rsu,
  options, bonus, sign_on, relocation_fee, currency, country_override, state_override, city_override, match_score,
  salary_asked, salary_asked_currency, 1
FROM applications;

DROP TABLE applications;
ALTER TABLE applications_new RENAME TO applications;

CREATE UNIQUE INDEX applications_live_posting ON applications (posting_id) WHERE deleted_at IS NULL;
CREATE INDEX applications_status ON applications (status);
CREATE INDEX applications_cv ON applications (cv_id);
