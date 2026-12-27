import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runAsCommand } from '@omac/base/main.ts';

type ShellRun = { id: string; path: string; command: string; started: number; finished: number | null; code: number | null; error: string };
const OUTPUT_BYTES = 200_000;

export const shellFolder = (state: string, id: string) => path.join(state, 'shell', id);

export function shellRuns(db: DatabaseSync, taskPath: string): ShellRun[] {
  if (!db.prepare("SELECT name FROM sqlite_master WHERE name = 'shell_runs'").get()) return [];
  return db.prepare('SELECT * FROM (SELECT rowid AS sequence, * FROM shell_runs WHERE path = ? ORDER BY started DESC, rowid DESC LIMIT 100) ORDER BY started, sequence').all(taskPath) as ShellRun[];
}

export function shellStarted(db: DatabaseSync, id: string, taskPath: string, command: string) {
  db.prepare('INSERT INTO shell_runs (id, path, command, started) VALUES (?, ?, ?, ?)').run(id, taskPath, command, Date.now() / 1000);
}

export function shellFailed(db: DatabaseSync, id: string, error: string) {
  db.prepare('UPDATE shell_runs SET error = ?, finished = ? WHERE id = ? AND finished IS NULL').run(error, Date.now() / 1000, id);
}

export function shellFinished(db: DatabaseSync, id: string, code: number) {
  db.prepare('UPDATE shell_runs SET code = ?, finished = ?, error = ? WHERE id = ?').run(code, Date.now() / 1000, '', id);
}

// Where the first whole character of BYTES starts: a tail read from the middle of a file may begin inside one.
function wholeCharacter(bytes: Buffer) {
  let at = 0;
  while (at < bytes.length && at < 4 && (bytes[at] & 0xc0) === 0x80) at += 1;
  return at;
}

const ESCAPES = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

// A command's output as a page shows it: without the colours and cursor moves of a terminal, and
// each line as its last carriage return left it (a progress bar is its last state).
export function readable(output: string) {
  return output.replace(ESCAPES, '').split('\n').map((line) => {
    const kept = line.endsWith('\r') ? line.slice(0, -1) : line;
    return kept.slice(kept.lastIndexOf('\r') + 1);
  }).join('\n');
}

// The outputs read last, each one read again only once its file changed: an open chat asks for
// them four times a second.
const OUTPUTS_KEPT = 200;
const outputs = new Map<string, { stamp: string; text: string }>();

function outputOf(file: string) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const stat = fs.fstatSync(fd, { bigint: true });
      const stamp = `${stat.ino}:${stat.mtimeNs}:${stat.size}`;
      const known = outputs.get(file);
      if (known?.stamp === stamp) return known.text;
      const size = Number(stat.size);
      const buffer = Buffer.alloc(Math.min(size, OUTPUT_BYTES));
      const read = fs.readSync(fd, buffer, 0, buffer.length, Math.max(0, size - buffer.length));
      const bytes = buffer.subarray(0, read);
      const text = `${size > OUTPUT_BYTES ? `[… ${file}]\n` : ''}${readable(bytes.subarray(size > OUTPUT_BYTES ? wholeCharacter(bytes) : 0).toString('utf8'))}`;
      outputs.delete(file);
      outputs.set(file, { stamp, text });
      for (const oldest of outputs.keys()) {
        if (outputs.size <= OUTPUTS_KEPT) break;
        outputs.delete(oldest);
      }
      return text;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

// since: only the commands run from then on (the conversation shown), the output of the others is not read.
export function shellMessages(db: DatabaseSync, state: string, taskPath: string, persist = true, since: number | null = null): Record<string, any>[] {
  return shellRuns(db, taskPath).flatMap((run) => {
    const folder = shellFolder(state, run.id);
    try {
      const code = fs.readFileSync(path.join(folder, 'code'), 'utf8').trim();
      if (/^[0-9]{1,3}$/.test(code) && run.code === null) {
        run.code = Number(code);
        run.finished = fs.statSync(path.join(folder, 'code')).mtimeMs / 1000;
        run.error = '';
        if (persist) db.prepare('UPDATE shell_runs SET code = ?, finished = ?, error = ? WHERE id = ?').run(run.code, run.finished, run.error, run.id);
      }
    } catch {}
    if (run.finished === null) {
      let alive = false;
      let pid = '';
      try {
        pid = fs.readFileSync(path.join(folder, 'pid'), 'utf8').trim();
        if (/^[1-9][0-9]*$/.test(pid)) { process.kill(Number(pid), 0); alive = true; }
      } catch {}
      const job = db.prepare('SELECT state FROM jobs WHERE id = ?').get(run.id) as { state: string } | undefined;
      if ((!alive && pid) || (!pid && job && job.state !== 'running')) {
        run.error = 'Shell interrupted; the command was not run again';
        run.finished = Date.now() / 1000;
        if (persist) shellFailed(db, run.id, run.error);
      }
    }
    if (since !== null && run.started < since) return [];
    const log = path.join(folder, 'output');
    return [
      { id: `shell-${run.id}`, role: 'user', text: `!${run.command}`, time: run.started, shell: true },
      { id: `shell-output-${run.id}`, role: 'assistant', text: outputOf(log), time: run.started, shell: true, command: run.command,
        running: run.finished === null, exitCode: run.code, failed: !!run.error || (run.code !== null && run.code !== 0), error: run.error, log },
    ];
  });
}

export function withShellLogs(db: DatabaseSync, taskPath: string, text: string): string {
  if (text.startsWith('!') || text.startsWith('/')) return text;
  const runs = shellRuns(db, taskPath);
  if (!runs.length) return text;
  const quoted = `'${taskPath.replaceAll("'", "'\\''")}'`;
  return `${text}\n\n[omac] Shell commands run directly by the user are available with: omac shell logs ${quoted}. Read their results as needed; do not run them again.`;
}

if (runAsCommand(import.meta)) {
  const [state, taskPath] = process.argv.slice(2);
  const file = path.join(state, 'omac.db');
  if (fs.existsSync(file)) {
    const database = new DatabaseSync(file, { readOnly: true });
    try {
      for (const message of shellMessages(database, state, taskPath, false)) {
        process.stdout.write(message.role === 'user' ? `${message.text}\n` : `${message.text}\n${message.error || (message.running ? 'running' : `exit ${message.exitCode}`)}\nLog: ${message.log}\n\n`);
      }
    } finally {
      database.close();
    }
  }
}
