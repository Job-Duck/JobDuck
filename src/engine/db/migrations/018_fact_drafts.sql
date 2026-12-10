CREATE TABLE fact_draft_sets (
  id INTEGER PRIMARY KEY,
  company TEXT NOT NULL CHECK (company <> ''),
  title TEXT NOT NULL CHECK (title <> ''),
  experience_index INTEGER CHECK (experience_index IS NULL OR experience_index >= 0),
  target TEXT NOT NULL DEFAULT 'fill_gaps' CHECK (target = 'fill_gaps' OR (target GLOB 'expand:[1-9]*' AND substr(target, 8) NOT GLOB '*[^0-9]*')),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'saved', 'discarded')),
  source TEXT NOT NULL CHECK (source IN ('dashboard', 'agent')),
  created_at TEXT NOT NULL,
  closed_at TEXT,
  CHECK ((status = 'open') = (closed_at IS NULL))
);

CREATE INDEX fact_draft_sets_status ON fact_draft_sets (status, created_at);

CREATE TABLE fact_drafts (
  id INTEGER PRIMARY KEY,
  set_id INTEGER NOT NULL REFERENCES fact_draft_sets (id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  selected INTEGER NOT NULL DEFAULT 1 CHECK (selected IN (0, 1)),
  project TEXT NOT NULL,
  category TEXT NOT NULL,
  action TEXT NOT NULL,
  outcome TEXT,
  metrics TEXT,
  skills TEXT CHECK (skills IS NULL OR (json_valid(skills) AND json_type(skills) = 'array')),
  tools TEXT CHECK (tools IS NULL OR (json_valid(tools) AND json_type(tools) = 'array')),
  basis TEXT NOT NULL,
  confidence TEXT,
  rationale TEXT
);

CREATE INDEX fact_drafts_set ON fact_drafts (set_id, sort_order);
