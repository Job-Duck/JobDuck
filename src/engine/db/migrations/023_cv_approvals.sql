CREATE TABLE cv_approvals (
  cv_id INTEGER PRIMARY KEY REFERENCES cvs (id),
  posting_id INTEGER REFERENCES postings (id),
  approved_at TEXT NOT NULL
);

CREATE TRIGGER cv_approvals_no_update BEFORE UPDATE ON cv_approvals
BEGIN SELECT RAISE(ABORT, 'a CV approval never changes once recorded'); END;
CREATE TRIGGER cv_approvals_no_delete BEFORE DELETE ON cv_approvals
BEGIN SELECT RAISE(ABORT, 'a CV approval never changes once recorded'); END;
