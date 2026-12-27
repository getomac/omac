// omac — what each agent session weighs in this server's memory (#1689): the resident memory of every process under its
// tmux panes (the agent, the tools it runs, its front), summed per checkout. The bash reads tmux and ps (`omac prim
// session-memory`, packages/agents/lib/sess.sh); this sums them, a process counted once.

const PANE = /^(.+)\|(\d+)$/;
const PROC = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/;

// PANES: `path|pane_pid` lines; PROCS: `pid ppid rss_kb` lines (ps -A -o pid=,ppid=,rss=). The sessions by checkout, in MB.
export function sessionMemory(panes: string, procs: string): { path: string; mb: number }[] {
  const rss = new Map<number, number>();
  const children = new Map<number, number[]>();
  for (const line of procs.split('\n')) {
    const match = PROC.exec(line);
    if (!match) continue;
    const [pid, ppid, kb] = [Number(match[1]), Number(match[2]), Number(match[3])];
    rss.set(pid, kb);
    children.set(ppid, [...(children.get(ppid) ?? []), pid]);
  }
  const seen = new Set<number>();
  const kbByPath = new Map<string, number>();
  for (const line of panes.split('\n')) {
    const match = PANE.exec(line.trim());
    if (!match || !rss.has(Number(match[2]))) continue;
    const path = match[1];
    let total = kbByPath.get(path) ?? 0;
    const stack = [Number(match[2])];
    while (stack.length) {
      const pid = stack.pop()!;
      if (seen.has(pid)) continue;
      seen.add(pid);
      total += rss.get(pid) ?? 0;
      stack.push(...(children.get(pid) ?? []));
    }
    kbByPath.set(path, total);
  }
  return [...kbByPath].map(([path, kb]) => ({ path, mb: Math.round(kb / 1024) }));
}
