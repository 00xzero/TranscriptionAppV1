#!/usr/bin/env bash
# Two-connection coverage for the People functions: a create sent twice at
# once, and an organisation deleted while someone is being put in it.
#
# LOCAL DATABASE ONLY. It commits a throwaway account and deletes it again on
# exit. Session A acts and sleeps before committing; session B starts while A
# still holds its locks, and must end after A lets go. Exits non-zero on the first wrong result.
set -euo pipefail

CONTAINER="${SUPABASE_DB_CONTAINER:-supabase_db_transcription-app-local}"
USER_ID='c0000000-0000-4000-8000-0000000000b1'
SUB='user_c00000000000400080000000000000b1'
PERSON='c3000000-0000-4000-8000-0000000000b1'
ORGANISATION='c4000000-0000-4000-8000-0000000000b1'
HOLD=2      # seconds session A keeps its transaction open

psql_run() {
  docker exec -i "$CONTAINER" psql -U postgres -d postgres -X -q -t -A -v ON_ERROR_STOP=1 -v VERBOSITY=verbose "$@"
}

# Runs SQL as the throwaway account inside one transaction. Prints the result,
# or "ERROR <sqlstate>" when the statement fails.
as_user() {
  local out
  if out=$(psql_run 2>&1 <<SQL
\set VERBOSITY verbose
BEGIN;
SET LOCAL application_name = 'overlap-caller';
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"$SUB","role":"authenticated"}';
$1
COMMIT;
SQL
  ); then
    echo "$out" | sed '/^$/d' | tail -1
  else
    echo "ERROR $(echo "$out" | sed -n 's/^ERROR: *\([0-9A-Z]\{5\}\):.*/\1/p' | head -1)"
  fi
}

# Session A: runs `sql` as the account and holds it for HOLD seconds.
hold_as_user() {
  psql_run >/dev/null <<SQL
BEGIN;
SET LOCAL application_name = 'overlap-holder';
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"$SUB","role":"authenticated"}';
$1
RESET ROLE;
SELECT pg_sleep($HOLD);
COMMIT;
SQL
}

query() { psql_run -c "$1" | sed '/^$/d' | tail -1; }
# Whether session A is in its sleep: it has done its work and not committed.
held() {
  local n
  n=$(query "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'overlap-holder' AND wait_event = 'PgSleep';") && [[ "$n" == 1 ]] && echo yes || echo no
}
until_held() { for _ in {1..50}; do [[ "$(held)" == yes ]] && return; sleep 0.05; done; echo "FAIL: session A never held its locks" >&2; exit 1; }
# Whether the call is seen waiting for a lock that session A holds.
blocked() {
  local n
  for _ in {1..40}; do
    n=$(query "SELECT count(*) FROM pg_stat_activity w, unnest(pg_blocking_pids(w.pid)) AS b(pid)
      JOIN pg_stat_activity a ON a.pid = b.pid
      WHERE w.application_name = 'overlap-caller' AND a.application_name = 'overlap-holder';") && [[ "$n" == 1 ]] && { echo yes; return; }
    sleep 0.05
  done
  echo no
}

expect() {
  local name="$1" got="$2" want="$3"
  if [[ "$got" != "$want" ]]; then
    echo "FAIL: $name: expected [$want], got [$got]" >&2
    exit 1
  fi
  echo "ok: $name"
}

waited="$(mktemp)"   # what blocked() saw
cleanup() { psql_run -c "DELETE FROM public.app_users WHERE id = '$USER_ID';" >/dev/null; }
trap 'cleanup; rm -f "$waited"' EXIT
cleanup
psql_run >/dev/null <<SQL
INSERT INTO public.app_users (id, workos_user_id) VALUES ('$USER_ID', '$SUB');
INSERT INTO public.organisations (id, user_id, name) VALUES ('$ORGANISATION', '$USER_ID', 'Closing');
SQL

# 1. The first send has not committed when its repeat arrives: the repeat
#    waits, then answers with the same person.
hold_as_user "SELECT public.create_person('Dana', '$PERSON');" & holder=$!
until_held
blocked > "$waited" & watch=$!
got=$(as_user "SELECT id FROM public.create_person('Dana', '$PERSON');")
wait "$watch"
wait "$holder"
expect "overlapping creates: the repeat waited" "$(cat "$waited")" "yes"
expect "overlapping creates: the same person" "$got" "$PERSON"
expect "overlapping creates: only one" "$(query "SELECT count(*) FROM public.people WHERE user_id = '$USER_ID';")" "1"

# 2. The organisation is deleted while the person is being put in it: refused,
#    never reported as done.
hold_as_user "SELECT public.delete_organisation('$ORGANISATION');" & holder=$!
until_held
blocked > "$waited" & watch=$!
got=$(as_user "SELECT public.set_person_organisation('$PERSON', NULL, '$ORGANISATION');")
wait "$watch"
wait "$holder"
expect "organisation deleted meanwhile: the change waited" "$(cat "$waited")" "yes"
expect "organisation deleted meanwhile: refused" "$got" "ERROR SP002"
expect "organisation deleted meanwhile: the person has none" \
  "$(query "SELECT organisation_id IS NULL FROM public.people WHERE id = '$PERSON';")" "t"

echo "people concurrency test passed"
