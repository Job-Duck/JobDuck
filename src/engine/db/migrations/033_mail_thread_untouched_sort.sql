ALTER TABLE mail_threads ADD COLUMN untouched_sort_id INTEGER REFERENCES mail_sorts(id);

CREATE INDEX mail_threads_untouched_sort ON mail_threads (untouched_sort_id);
