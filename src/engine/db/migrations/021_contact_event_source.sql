ALTER TABLE contact_events
  ADD COLUMN source TEXT NOT NULL DEFAULT 'agent' CHECK (source IN ('agent', 'dashboard', 'sync', 'user'));
