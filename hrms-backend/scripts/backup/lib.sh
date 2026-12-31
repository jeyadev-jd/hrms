# Shared by backup.sh and restore-test.sh (sourced, not run).
BE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$BE"
# Read only the variables we need from .env (it is not a shell script: values may contain < > or spaces).
envget() {
  [ -f .env ] || return 0
  { grep -E "^$1=" .env || true; } | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'
}
for v in DATABASE_URL BACKUP_DATABASE_URL STORAGE_DRIVER STORAGE_DIR; do
  if [ -z "${!v:-}" ]; then export "$v=$(envget "$v")"; fi
done
# The application's own role (hrms_app) cannot dump every table or create a database: use the owner's URL.
DATABASE_URL="${BACKUP_DATABASE_URL:-$DATABASE_URL}"; export DATABASE_URL
: "${DATABASE_URL:?DATABASE_URL not set}"
BACKUP_DIR="${BACKUP_DIR:-$BE/backups}"

# Split the URL into libpq variables, so the password is not visible in the process list and sslmode is kept.
split="$(node -e '
  const u = new URL(process.env.DATABASE_URL), d = decodeURIComponent;
  const out = [u.hostname, u.port || "5432", d(u.username), d(u.password), d(u.pathname.slice(1)), u.searchParams.get("sslmode") || "prefer"];
  if (out.some((x) => x.includes("\n"))) process.exit(1);
  console.log(out.join("\n"));')"
{ read -r PGHOST; read -r PGPORT; read -r PGUSER; read -r PGPASSWORD; read -r PGDATABASE; read -r PGSSLMODE; } <<< "$split"
export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE

# PG_DUMP=host runs the client programs here; the default runs them inside the "db" container of docker compose.
pg() {
  local tool="$1"; shift
  if [ "${PG_DUMP:-container}" = host ]; then "$tool" "$@"
  else docker compose exec -T db "$tool" -U "$PGUSER" "$@"; fi
}
