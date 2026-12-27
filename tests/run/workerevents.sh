# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/workerevents/.
#
#   workerevents/NAME.json   a worker's state dir for one task (`watched`, and `files`: each name and its content, @STATE@
#                            the dir), anonymized from a real one: the events the worker's daemon sends of it in its first
#                            batch (nextBatch, packages/workers/core/worker.ts), without their time; packages/code/core/relay.test.ts replays the same
#                            sample through the Core

run_workerevents() {
  node --input-type=module -e '
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { nextBatch } = await import(process.argv[1] + "/packages/workers/core/worker.ts");
    const sample = JSON.parse(fs.readFileSync(process.argv[2], "utf-8"));
    const state = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "relay-"));
    for (const [name, text] of Object.entries(sample.files)) {
      fs.mkdirSync(path.dirname(path.join(state, name)), { recursive: true });
      fs.writeFileSync(path.join(state, name), text.replaceAll("@STATE@", state));
    }
    const fresh = { seq: 0, files: {}, transcript: { file: "", offset: 0 }, git: "", commands: 0 };
    const { batch } = nextBatch(state, sample.watched, fresh, null);
    fs.rmSync(state, { recursive: true, force: true });
    for (const { at, ...event } of batch?.events ?? []) console.log(JSON.stringify(event));
  ' "$OMAC_HOME" "$1"
}
