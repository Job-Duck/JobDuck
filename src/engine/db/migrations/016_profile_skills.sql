-- jobduck:foreign_keys=off
CREATE TABLE profile_skills (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  key TEXT NOT NULL UNIQUE CHECK (key <> ''),
  category TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('profile', 'market', 'user')),
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'accepted', 'rejected')),
  level TEXT CHECK (level IS NULL OR level IN ('familiar', 'proficient', 'expert')),
  market_share REAL CHECK (market_share IS NULL OR (market_share >= 0 AND market_share <= 1)),
  target_title TEXT,
  evidence_fact_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(evidence_fact_ids) AND json_type(evidence_fact_ids) = 'array'),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX profile_skills_status ON profile_skills (status, category, sort_order);

CREATE TABLE profile_skill_revisions (
  id INTEGER PRIMARY KEY,
  skill_id INTEGER NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  level TEXT CHECK (level IS NULL OR level IN ('familiar', 'proficient', 'expert')),
  created_at TEXT NOT NULL,
  UNIQUE (skill_id, revision)
);

CREATE TRIGGER profile_skill_revisions_no_update BEFORE UPDATE ON profile_skill_revisions
BEGIN SELECT RAISE(ABORT, 'profile skill revisions are append-only'); END;
CREATE TRIGGER profile_skill_revisions_no_delete BEFORE DELETE ON profile_skill_revisions
BEGIN SELECT RAISE(ABORT, 'profile skill revisions are append-only'); END;

-- The profile's skills list is split into rows on the next open (syncProfileSkills), which needs the key rule in code.
INSERT INTO settings (key, value, updated_at)
VALUES ('profile_skills.import_pending', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- cv_parts never changes once saved, so this rebuild is the one place its triggers are dropped and recreated.
DROP TRIGGER cv_parts_only_while_unsealed;
DROP TRIGGER cv_parts_no_update;
DROP TRIGGER cv_parts_no_delete;

CREATE TABLE cv_parts_new (
  cv_id INTEGER NOT NULL REFERENCES cvs (id),
  position INTEGER NOT NULL CHECK (position >= 1),
  block TEXT NOT NULL CHECK (block IN ('contact', 'summary', 'education', 'skills', 'experience')),
  block_version INTEGER,
  fact_revision_id INTEGER REFERENCES profile_fact_revisions (id),
  skill_revision_id INTEGER REFERENCES profile_skill_revisions (id),
  PRIMARY KEY (cv_id, position),
  FOREIGN KEY (block, block_version) REFERENCES profile_block_versions (block, version),
  CHECK ((block_version IS NOT NULL) + (fact_revision_id IS NOT NULL) + (skill_revision_id IS NOT NULL) = 1),
  CHECK (fact_revision_id IS NULL OR block = 'experience'),
  CHECK (skill_revision_id IS NULL OR block = 'skills')
);

INSERT INTO cv_parts_new (cv_id, position, block, block_version, fact_revision_id)
SELECT cv_id, position, block, block_version, fact_revision_id FROM cv_parts;

DROP TABLE cv_parts;
ALTER TABLE cv_parts_new RENAME TO cv_parts;

CREATE TRIGGER cv_parts_only_while_unsealed BEFORE INSERT ON cv_parts
WHEN EXISTS (SELECT 1 FROM cv_seals WHERE cv_id = NEW.cv_id)
BEGIN SELECT RAISE(ABORT, 'a CV never changes once saved; create a new one'); END;
CREATE TRIGGER cv_parts_no_update BEFORE UPDATE ON cv_parts
BEGIN SELECT RAISE(ABORT, 'a CV never changes once saved; create a new one'); END;
CREATE TRIGGER cv_parts_no_delete BEFORE DELETE ON cv_parts
BEGIN SELECT RAISE(ABORT, 'a CV never changes once saved; create a new one'); END;
