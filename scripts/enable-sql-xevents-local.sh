#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if ! command -v sqlcmd >/dev/null 2>&1; then
    printf '%s\n' 'Install Microsoft sqlcmd tools and add sqlcmd to PATH.' >&2
    exit 1
fi

if [[ ! -f .env ]]; then
    printf '%s\n' 'Missing .env; create it before configuring SQL Server Audit.' >&2
    exit 1
fi

set -a
. ./.env
set +a

: "${SECURENOTES_SQL_ADMIN_USER:?Set SECURENOTES_SQL_ADMIN_USER to an existing SQL Server sysadmin login.}"
: "${SECURENOTES_SQL_ADMIN_PASSWORD:?Set SECURENOTES_SQL_ADMIN_PASSWORD for that sysadmin login.}"
: "${SECURENOTES_XEVENTS_PATH:?Set SECURENOTES_XEVENTS_PATH to a writable Windows .xel path.}"

sql_server="${SECURENOTES_SQL_SERVER:-localhost,1433}"
xevents_path="${SECURENOTES_XEVENTS_PATH//\//\\}"
if [[ "$xevents_path" != [A-Za-z]:\\* ]]; then
    printf 'SECURENOTES_XEVENTS_PATH must be an absolute Windows path, for example D:\\SQL\\Log\\SecureNotesSecurityAudit.xel.\n' >&2
    exit 1
fi
temporary_sql_file="$(mktemp)"
trap 'rm -f "$temporary_sql_file"' EXIT

while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line//\$(XEVENTS_PATH)/$xevents_path}"
    printf '%s\n' "$line" >> "$temporary_sql_file"
done < database/009_p9_xevents.sql

sqlcmd_file_path() {
    case "$(uname -s)" in
        MINGW*|MSYS*|CYGWIN*)
            cygpath -w "$1"
            ;;
        *)
            printf '%s\n' "$1"
            ;;
    esac
}

sql_file="$(sqlcmd_file_path "$temporary_sql_file")"
SQLCMDPASSWORD="$SECURENOTES_SQL_ADMIN_PASSWORD" sqlcmd \
    -C -S "$sql_server" -U "$SECURENOTES_SQL_ADMIN_USER" -d master -b \
    -i "$sql_file"

printf 'SQL Server Extended Events enabled at %s.\n' "$SECURENOTES_XEVENTS_PATH"
