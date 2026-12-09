CREATE TABLE cv_documents (
  cv_id INTEGER PRIMARY KEY REFERENCES cvs (id),
  document TEXT NOT NULL CHECK (json_valid(document) AND json_type(document) = 'object'),
  author TEXT NOT NULL CHECK (author IN ('user', 'agent')),
  created_at TEXT NOT NULL
);

CREATE TRIGGER cv_documents_no_update BEFORE UPDATE ON cv_documents
BEGIN SELECT RAISE(ABORT, 'a CV document never changes once saved; save an edited CV instead'); END;
CREATE TRIGGER cv_documents_no_delete BEFORE DELETE ON cv_documents
BEGIN SELECT RAISE(ABORT, 'a CV document never changes once saved; save an edited CV instead'); END;
