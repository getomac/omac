// omac — when the browser of a task's agent closes to give its memory back (#2079): some 400 MB of Chrome for a page nobody
// looks at. Decisions alone, no clock and no browser; browserGate.ts closes it and opens it again at the agent's next call.

export const TURN_REST_MS = 10 * 60_000;
// The turn goes on without the browser: the time Playwright itself waited before it closed one, its session lost.
export const CALL_REST_MS = 60 * 60_000;

// The agent's turn, from the status its hooks write; null when it cannot be told.
export type Turn = { over: boolean; since: number } | null;

// The line `status epoch …` of agents/NAME (packages/agents/lib/sess.sh). One that waits on the user works no more.
export function turnOf(line: string): Turn {
  const [status, epoch] = line.trim().split(/\s+/);
  return status && Number(epoch) > 0 ? { over: status !== 'working', since: Number(epoch) * 1000 } : null;
}

// LEFT: the last time the browser served, a call, a hand or a screen. HELP: when the agent asked for the user's hand in its
// browser (omac report --browser), 0 without; it stands until the browser serves again, and they must find it open.
export function mayRest({ now, left, turn, help }: { now: number; left: number; turn: Turn; help: number }): boolean {
  if (help && help + 1000 >= left) return false;
  if (now - left >= CALL_REST_MS) return true;
  return !!turn?.over && now - left >= TURN_REST_MS && now - turn.since >= TURN_REST_MS;
}
