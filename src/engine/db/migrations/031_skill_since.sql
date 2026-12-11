ALTER TABLE profile_skills ADD COLUMN since TEXT CHECK (
  since IS NULL
  OR since GLOB '[0-9][0-9][0-9][0-9]'
  OR (since GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND CAST(substr(since, 6, 2) AS INTEGER) BETWEEN 1 AND 12)
);
