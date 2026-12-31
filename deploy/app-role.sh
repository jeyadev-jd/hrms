#!/bin/sh
# AS-1: gives the least-privilege role hrms_app a login password. The API and the worker connect as this role.
# Runs after every migration (service "app-role"); safe to repeat, and it is how the password is changed.
# Needs PGHOST, PGUSER (the database owner), PGPASSWORD, PGDATABASE and APP_DB_PASSWORD.
set -eu
: "${APP_DB_PASSWORD:?set APP_DB_PASSWORD}"
psql -X -q -v ON_ERROR_STOP=1 <<'SQL'
-- Keep the statement (it holds the password) out of the server log, even when it fails.
SET log_min_error_statement = panic;
SET log_min_duration_statement = -1;
\getenv app_password APP_DB_PASSWORD
ALTER ROLE hrms_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'app_password';
SQL
echo "hrms_app can sign in"
