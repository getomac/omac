# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/dbclone/.
# shellcheck disable=SC1090,SC2016,SC2034

# A worktree's copy of a Postgres database (envstack_clone, docs/ENVIRONMENTS.md § 6.6): the real OMAC_PG_DB_SH run by a
# `docker exec` stub, with psql and pg_dump stubs on its PATH that keep the databases in a file. A fixture sets DBS (the
# databases there), SIZE (the source's bytes), TEMPLATE (ok, or busy: the source has open connections), DB_CLONE_MAX_MB,
# then calls `clone SOURCE TARGET`.
run_dbclone() {
  (
    local home bin
    home=$(mktemp -d); bin="$home/bin"; mkdir -p "$bin"
    DBS="" SIZE=0 TEMPLATE=ok
    unset DB_CLONE_MAX_MB
    cat > "$bin/psql" <<'STUB'
#!/bin/sh
sql=""; db=""
while [ $# -gt 0 ]; do case "$1" in -c|-tAc) sql="$2"; shift ;; -d) db="$2"; shift ;; esac; shift; done
has() { grep -qx "$1" "$STUB/dbs"; }
name() { printf '%s' "$1" | sed -E "s/.*$2 \"?'?([^\"' ]+).*/\1/"; }
if [ -z "$sql" ]; then echo "psql: restored into $db: $(cat)" >> "$STUB/calls"; exit 0; fi
echo "psql: $sql" >> "$STUB/calls"
case "$sql" in
  *"FROM pg_database WHERE datname"*) has "$(name "$sql" "datname =")" && echo 1 ;;
  *pg_database_size*) cat "$STUB/size" ;;
  *TEMPLATE*) [ "$(cat "$STUB/template")" = ok ] || { echo 'ERROR: source database "x" is being accessed by other users' >&2; exit 1; }
              name "$sql" "DATABASE" >> "$STUB/dbs"; echo >> "$STUB/dbs" ;;
  "CREATE DATABASE"*) name "$sql" "DATABASE" >> "$STUB/dbs"; echo >> "$STUB/dbs" ;;
  "DROP DATABASE"*) grep -vx "$(name "$sql" "EXISTS\\|DATABASE")" "$STUB/dbs" > "$STUB/dbs.new"; mv "$STUB/dbs.new" "$STUB/dbs" ;;
esac
STUB
    printf '#!/bin/sh\necho "pg_dump: $*" >> "$STUB/calls"\necho "the rows of $3"\n' > "$bin/pg_dump"
    chmod +x "$bin/psql" "$bin/pg_dump"
    envstack_main_container() { echo c1; }
    docker() {
      shift 3
      [ "$1" = sh ] && [ "$2" = -c ] || return 1
      STUB="$home" PATH="$bin:$PATH" sh -c "$3" "${@:4}"
    }
    clone() {
      printf '%s\n' $DBS > "$home/dbs"; printf '%s' "$SIZE" > "$home/size"; printf '%s' "$TEMPLATE" > "$home/template"; : > "$home/calls"
      ENVSTACK_SEED_WHY=""
      local out rc
      out=$(envstack_clone postgres postgres "$1" "$2"); rc=$?
      echo "rc $rc${out:+: $out}${ENVSTACK_SEED_WHY:+ (seed: $ENVSTACK_SEED_WHY)}"
      sed 's/^/  /' "$home/calls"
      echo "  databases: $(grep . "$home/dbs" | sort | tr '\n' ' ')"
    }
    . "$1"
    rm -rf "$home"
  )
}
