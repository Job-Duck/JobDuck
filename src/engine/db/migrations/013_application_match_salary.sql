ALTER TABLE applications ADD COLUMN match_score INTEGER CHECK (match_score IS NULL OR (match_score >= 0 AND match_score <= 100));
ALTER TABLE applications ADD COLUMN salary_asked INTEGER CHECK (salary_asked IS NULL OR salary_asked >= 0);
ALTER TABLE applications ADD COLUMN salary_asked_currency TEXT;
