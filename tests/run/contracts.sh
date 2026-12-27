# shellcheck shell=bash
# omac — tests/run.sh: the contracts check, run once on the whole checkout.
# shellcheck disable=SC1090,SC2016,SC2034

contracts_check() {
  local header look file actual
  header=$(OBSERVE_TS="$OMAC_HOME/packages/code/core/observe.ts" node --disable-warning=ExperimentalWarning -e 'import(process.env.OBSERVE_TS).then((m) => console.log(m.TASK_COLUMNS.join("\t")))')
  [ -n "$header" ] || { echo 'TASK_COLUMNS of packages/code/core/observe.ts not found'; return 1; }
  look=$(LOOK_TS="$OMAC_HOME/packages/code/core/taskLook.ts" node --disable-warning=ExperimentalWarning -e 'import(process.env.LOOK_TS).then((m) => console.log(m.LOOK_FIELDS.join("\t")))')
  [ -n "$look" ] || { echo 'LOOK_FIELDS of packages/code/core/taskLook.ts not found'; return 1; }
  actual=$(jq -r '.["$defs"].task.required | join("\t")' "$OMAC_HOME/tests/serve/api.schema.json")
  [ "$actual" = "$header"$'\t'"$look" ] || { echo 'schema task columns differ from TASK_COLUMNS (observe.ts) then LOOK_FIELDS (taskLook.ts)'; return 1; }
  for file in "$OMAC_HOME/tests/serve/state/tasks.tsv" "$OMAC_HOME/tests/serve/showcase/state/tasks.tsv"; do
    IFS= read -r actual < "$file"
    [ "$actual" = "$header" ] || { echo "$file: columns differ from packages/code/core/observe.ts"; return 1; }
  done
}
