#!/usr/bin/env bash
# Only a disposable cluster. Never accept an existing service, URL or password.
set -euo pipefail
cd "$(dirname "$0")/../.."
bindir="$(pg_config --bindir)"
work=$(mktemp -d /tmp/finder-pg.XXXXXXXX)
trap 'if [[ -f "$work/db/postmaster.pid" ]]; then "$bindir/pg_ctl" -D "$work/db" -m immediate -w stop >/dev/null; fi; rm -rf "$work"' EXIT
# Use a private Unix socket, no TCP listener and no inherited libpq settings.
clean=(env -i PATH="$bindir:/usr/bin:/bin" HOME="$work" LC_ALL=C)
"${clean[@]}" "$bindir/initdb" -D "$work/db" -U fixture --no-locale -E UTF8 --auth-local=trust --auth-host=reject >"$work/init.log"
"${clean[@]}" "$bindir/pg_ctl" -D "$work/db" -l "$work/server.log" \
    -o "-c listen_addresses='' -c unix_socket_directories=$work" -w start >/dev/null
"${clean[@]}" "$bindir/psql" -X -q -v ON_ERROR_STOP=1 -h "$work" -U fixture -d postgres \
    -c BEGIN -f catalog/migrations/001_metadata.sql -c ROLLBACK \
    -c "SELECT 1 / (to_regnamespace('finder') IS NULL)::int AS rollback_ok" \
    -c BEGIN -f catalog/migrations/001_metadata.sql -c COMMIT -f benchmarks/postgres/contract.sql
