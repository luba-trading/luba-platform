#!/bin/bash
# Local stand-in for supabase/tests/run.py using a system-wide psql.
set -u
DB="lubatest"
PSQL="psql -h /tmp -p 55432 -U postgres -X -q -v ON_ERROR_STOP=1"
psql -h /tmp -p 55432 -U postgres -q -c "drop database if exists $DB" -c "create database $DB" -c "drop role if exists anon" -c "drop role if exists authenticated" -c "drop role if exists service_role" >/dev/null 2>&1
for f in supabase/tests/local_supabase_stub.sql supabase/migrations/*.sql supabase/tests/helpers.sql; do
  if ! $PSQL -d $DB -f "$f" > /tmp/out.log 2>/tmp/err.log; then
    echo "SETUP FAILED in $f"; tail -20 /tmp/err.log; exit 2
  fi
done
echo "Applied $(ls supabase/migrations/*.sql | wc -l) migrations."
failed=0
for f in supabase/tests/[0-9][0-9]_*.sql; do
  if $PSQL -d $DB -f "$f" > /tmp/out.log 2>/tmp/err.log; then
    echo "ok    $(basename $f) ($(grep -c 'pass: ' /tmp/err.log) checks)"
  else
    echo "FAIL  $(basename $f)"; grep -E "FAIL|ERROR" /tmp/err.log | head -4; failed=1
  fi
done
[ $failed -eq 0 ] && echo "All test files passed." || echo "FAILURES"
exit $failed
