ALTER TABLE mail_sorts ADD COLUMN searched_after TEXT;
ALTER TABLE mail_sorts ADD COLUMN window_recorded INTEGER NOT NULL DEFAULT 0;
