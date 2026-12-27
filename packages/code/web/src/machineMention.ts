// omac — @machine in the companion's chat (#1746): the machines a task may start on, this server first, then the paired
// workers; the one typed after @ proposes its matches, and the names typed are drawn as pills. The server reads the same
// names again (mentionedMachine, packages/workers/core/workers.ts) and tells the companion which one the user chose.

// The mention being typed at the caret: from its @ (at the start or after a blank) to the caret, else null.
export function typedMention(text: string, caret: number): { from: number; query: string } | null {
  const match = /(^|\s)@([\p{L}\p{N}_.-]*)$/u.exec(text.slice(0, caret));
  return match ? { from: match.index + match[1].length, query: match[2] } : null;
}

// A machine's state for a launch, as the Core decides it (launchChoices, packages/workers/core/workers.ts, #1904): ready, offline,
// stale (another omac than this server's) or never connected; WHY says it in a sentence.
export type LaunchState = 'ready' | 'offline' | 'stale' | 'never';
export type MachineOption = { name: string; here: boolean; online: boolean; isDefault: boolean; state: LaunchState; why: string };
type Worker = { name: string; online: boolean; state?: LaunchState; why?: string };

// The machines of a start: this server under HERE (OMAC_VPS_LABEL, else vps), then the workers by name. The project's
// PROJECT_WORKER is its default (vps: this server); none when omac places its tasks.
export function machineOptions(workers: Worker[], here: string, projectWorker: string): MachineOption[] {
  const wanted = (projectWorker === 'vps' ? here : projectWorker).toLowerCase();
  return [{ name: here, online: true, state: 'ready' as const, why: '' }, ...[...workers].sort((a, b) => a.name.localeCompare(b.name))]
    .map((one, index) => ({
      name: one.name, here: index === 0, online: one.online, isDefault: !!wanted && one.name.toLowerCase() === wanted,
      state: one.state ?? (one.online ? 'ready' : 'offline'), why: one.why ?? '',
    }));
}

// The machine field of a launch (#1904), the Start's and the free session's: none without a worker (nothing to choose); else
// Automatic, this server (vps), then each worker, one that is not ready kept in the list, off with its state and why. PRESELECTED
// (auto, vps or a worker's name) is the one chosen first, Automatic when it names a machine that cannot take it now.
export const AUTO_MACHINE = 'auto';
export type LaunchMachine = { name: string; hint: string; selected: string; off?: LaunchState; why?: string };
export function launchMachines(options: MachineOption[], preselected: string): LaunchMachine[] {
  if (options.length < 2) return [];
  const [here, ...workers] = options;
  const usable = preselected === AUTO_MACHINE || preselected === 'vps' || preselected === here.name ? (preselected === here.name ? 'vps' : preselected)
    : workers.some((one) => one.name === preselected && one.state === 'ready') ? preselected : AUTO_MACHINE;
  const row = (name: string, off?: LaunchState, why?: string): LaunchMachine => ({ name, hint: '', selected: name === usable ? '1' : '', ...(off ? { off, why } : {}) });
  return [row(AUTO_MACHINE), row('vps'), ...workers.map((one) => (one.state === 'ready' ? row(one.name) : row(one.name, one.state, one.why)))];
}

// The machines a typed @QUERY proposes: those whose name starts with it, then those that contain it.
export function machineMatches(options: MachineOption[], query: string): MachineOption[] {
  const typed = query.toLowerCase();
  const starting = options.filter((one) => one.name.toLowerCase().startsWith(typed));
  return [...starting, ...options.filter((one) => !starting.includes(one) && one.name.toLowerCase().includes(typed))];
}

// The machine being typed at the caret, from its @: its matches, else null.
export function typedMachine(text: string, caret: number, options: MachineOption[]): { from: number; items: MachineOption[] } | null {
  const typing = typedMention(text, caret);
  return typing ? { from: typing.from, items: machineMatches(options, typing.query) } : null;
}

// The machine a name names, whatever its case.
export const machineNamed = (name: string, options: MachineOption[]): MachineOption | undefined =>
  options.find((one) => one.name.toLowerCase() === name.replace(/^@/, '').toLowerCase());

// The known machines a text names, where each starts (its @) and how long it is; another @word is no machine, left as text.
export function machinesIn(text: string, options: MachineOption[]): { at: number; length: number; machine: MachineOption }[] {
  const found: { at: number; length: number; machine: MachineOption }[] = [];
  for (const match of text.matchAll(/(^|\s)@([\p{L}\p{N}_.-]*[\p{L}\p{N}_])/gu)) {
    const machine = machineNamed(match[2], options);
    if (machine) found.push({ at: (match.index ?? 0) + match[1].length, length: match[2].length + 1, machine });
  }
  return found;
}
