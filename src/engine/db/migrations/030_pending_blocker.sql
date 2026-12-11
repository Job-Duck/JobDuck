-- jobduck:foreign_keys=off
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
  cv_id INTEGER NOT NULL DEFAULT 0 REFERENCES cvs (id),
  applied_via TEXT,
  approval TEXT,
  approved_at TEXT,
  confirmation_url TEXT,
  confirmation_ref TEXT,
  poor_fit_reason TEXT,
  reapplied_from INTEGER REFERENCES applications (id),
  pending_blocker TEXT CHECK (pending_blocker IS NULL OR pending_blocker IN (
    'answer', 'verification', 'user_action', 'essay_approval', 'cv_approval', 'gap_proposal',
    'posting_closed', 'not_eligible', 'poor_fit', 'check_submission', 'review', 'ready', 'other'
  )),
  pending_key TEXT CHECK (pending_key IS NULL OR length(trim(pending_key)) > 0),
  CHECK (status <> 'pending' OR pending_reason IS NOT NULL),
  CHECK ((status = 'pending') = (pending_blocker IS NOT NULL)),
  CHECK (pending_key IS NULL OR pending_blocker IS NOT NULL),
  CHECK (pending_blocker <> 'answer' OR pending_key IS NOT NULL)
);

INSERT INTO applications_new (
  id, posting_id, status, pending_reason, applied_at, closed_at, closed_by, note, extracted,
  title_override, company_override, location_override, created_at, updated_at, deleted_at,
  salary_min, salary_max, salary_offered, rsu, options, bonus, sign_on, relocation_fee,
  currency, country_override, state_override, city_override,
  match_score, salary_asked, salary_asked_currency, cv_id, applied_via, approval, approved_at,
  confirmation_url, confirmation_ref, poor_fit_reason, reapplied_from, pending_blocker, pending_key
)
SELECT
  id, posting_id, status, pending_reason, applied_at, closed_at, closed_by, note, extracted,
  title_override, company_override, location_override, created_at, updated_at, deleted_at,
  salary_min, salary_max, salary_offered, rsu, options, bonus, sign_on, relocation_fee,
  currency, country_override, state_override, city_override,
  match_score, salary_asked, salary_asked_currency, cv_id, applied_via, approval, approved_at,
  confirmation_url, confirmation_ref, poor_fit_reason, reapplied_from,
  CASE WHEN status = 'pending' THEN CASE WHEN pending_reason = 'check_submission' THEN 'check_submission' ELSE 'other' END END,
  NULL
FROM applications;

DROP TABLE applications;
ALTER TABLE applications_new RENAME TO applications;

CREATE UNIQUE INDEX applications_live_posting ON applications (posting_id) WHERE deleted_at IS NULL;
CREATE INDEX applications_status ON applications (status);
CREATE INDEX applications_cv ON applications (cv_id);
CREATE INDEX applications_pending_blocker ON applications (pending_blocker, pending_key) WHERE pending_blocker IS NOT NULL;

CREATE TRIGGER applications_bind_unrecorded_cv AFTER INSERT ON applications
WHEN NEW.cv_id = 0
BEGIN
  UPDATE applications SET cv_id = COALESCE(
    (SELECT id FROM cvs WHERE kind = 'original' ORDER BY id DESC LIMIT 1),
    (SELECT id FROM cvs WHERE id > 0 ORDER BY id DESC LIMIT 1),
    0
  ) WHERE id = NEW.id;
END;
