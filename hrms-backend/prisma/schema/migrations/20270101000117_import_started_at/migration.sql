-- FR-DIM-003: distinguish interrupted import attempts from live workers.
ALTER TABLE import_jobs ADD COLUMN started_at TIMESTAMPTZ;
