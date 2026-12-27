# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/envsource/.
# shellcheck disable=SC1090,SC2016,SC2034

# Where a project's environment comes from (docs/ENVIRONMENTS.md § 9.1, #1809), with the real Core: the one omac keeps
# (packages/code/core/envtrust.ts keep), else the repository's .omac.yml once validated, else the project's settings. A
# fixture calls `setting KEY=VALUE…` (the project's settings, as the Settings view saves them), `yml TEXT` (the .omac.yml of
# its checkout), `validate` (the user validates that file), `keep TEXT` (the user keeps an environment in omac), then `show`
# (project_load and omac env show), or `on_worker` (a task on a worker: the VPS's settings of the task written there, its
# clone without .omac.yml).
run_envsource() {
  (
    local home root
    home=$(project_realpath "$(mktemp -d)")
    HOME="$home"; XDG_STATE_HOME="$home/state"; export HOME XDG_STATE_HOME
    root="$home/shop"; mkdir -p "$root" "$home/state"
    git init -q -b main "$root"
    envtrust() {
      node --disable-warning=ExperimentalWarning --input-type=module -e "
        import { openDatabase } from '$CHECKOUT_PACKAGES/base/core/db.ts';
        import { fingerprint, keep, validate } from '$CHECKOUT_PACKAGES/code/core/envtrust.ts';
        const [dir, root, action, text] = process.argv.slice(1);
        const db = openDatabase(dir + '/omac.db');
        if (action === 'keep') keep(db, dir, root, text, 1); else validate(db, dir, root, text, fingerprint(text), 1);
        db.close();" "$(dirname "$(project_state x)")" "$root" "$@"
    }
    setting() { fixture_project shop "$root" "$@"; }
    yml() { printf '%s' "$1" > "$root/.omac.yml"; }
    validate() { envtrust validate "$(cat "$root/.omac.yml")"$'\n'; }
    keep() { envtrust keep "$1"; }
    show() {
      PROJECT_SETTINGS_TEXT=unset
      project_load "$root"
      echo "dev: $PROJECT_DEV"
      echo "url: ${PROJECT_URL_PATH:--}"
      echo "test: ${PROJECT_TEST:--}"
      echo "processes: $(env_processes | tr '\n' ' ')"
      (cd "$root" && cmd_env show) | sed "s|$home|~|g" | awk 'NR == 1'
      (cd "$root" && cmd_env show --tsv) | awk 'NR == 1'
    }
    on_worker() {
      local settings clone="$home/worker/shop" task
      settings=$(PROJECT_SETTINGS_TEXT=unset; worker_project_settings "$root")
      echo "sent: $(jq -c '{PROJECT_ENV_SHA: (.PROJECT_ENV_SHA // "" | length), PROJECT_ENV_KEPT: (.PROJECT_ENV_KEPT // "-")}' <<< "$settings")"
      worker_project_settings_valid "$settings" && echo "valid: yes" || echo "valid: no"
      XDG_STATE_HOME="$home/worker-state"; mkdir -p "$XDG_STATE_HOME/omac"
      printf 'OMAC_WORKER_URL=x\n' > "$(worker_conf_file)"
      git clone -q "$root" "$clone" 2>/dev/null
      git -C "$clone" worktree add -q -b 7-cart "$home/worker/shop-7" 2>/dev/null
      task="$home/worker/shop-7"
      worker_task_settings_write "$task" "$settings"
      fixture_project shop "$clone" PROJECT_PATH="$clone"
      PROJECT_SETTINGS_TEXT=unset
      project_load "$task"
      echo "worker dev: $PROJECT_DEV"
      echo "worker url: ${PROJECT_URL_PATH:--}"
      echo "worker processes: $(env_processes | tr '\n' ' ')"
      echo "worker source: $(env_source "$PROJECT_ROOT")"
      git -C "$task" status --porcelain --ignored | sed 's/^/clone: /'
      [ -e "$task/.omac.yml" ] || [ -e "$clone/.omac.yml" ] && echo "clone has .omac.yml" || echo "clone has no .omac.yml"
    }
    . "$1"
    rm -rf "$home"
  )
}
