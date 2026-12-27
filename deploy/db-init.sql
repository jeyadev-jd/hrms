-- First start of a new production database only (docker-entrypoint-initdb.d).
-- NFR-DB-002: query statistics for the weekly slow-query review.
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
