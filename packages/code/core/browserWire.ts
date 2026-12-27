// omac — what the browser of a task's agent says to the cockpit and hears from it (#2071): the messages between the gate
// (browserGate.ts, in the browser's own MCP process), the Core (browserView.ts), a worker's daemon (browserLink.ts) and the
// page (packages/code/web/src/browserLive.ts). A message is a JSON head and, for an image, its bytes. Nothing of Node here:
// the page reads it too.

export type Gesture = {
  at: number;
  // open, click, fill… (kindOf, browserGate.ts), or `take` and `give` for the user's hand.
  kind: string;
  // What it was done on, as the agent named it: a link, a field, an address. Never a value typed.
  name: string;
  by: 'agent' | 'user';
  failed?: boolean;
};

export type BrowserState = {
  // open: a page to show. closed: the browser is gone, its last page is kept.
  live: 'open' | 'closed';
  url: string;
  title: string;
  who: 'agent' | 'asked' | 'user';
  // The screen that has the hand, or asked for it.
  screen: string;
  // When a hand nobody uses goes back by itself, said in its last minute only.
  endsAt?: number;
  // Why the hand cannot be taken ('' when it can).
  noHand: string;
  doing: Gesture | null;
  history: Gesture[];
  size: { width: number; height: number };
  dialog?: { type: string; message: string };
  at: number;
  // Closed by the gate itself, at rest: the agent opens it again at its next gesture (browserRest.ts).
  asleep?: boolean;
  // Said by the Core: the worker is not heard any more, its browser may still run.
  cut?: boolean;
};

export type Input =
  | { kind: 'move'; x: number; y: number }
  | { kind: 'down' | 'up'; x: number; y: number; button: 'left' | 'middle' | 'right'; count: number }
  | { kind: 'wheel'; x: number; y: number; dx: number; dy: number }
  | { kind: 'key'; key: string }
  | { kind: 'text'; text: string }
  | { kind: 'go'; to: 'back' | 'forward' | 'reload' }
  | { kind: 'dialog'; accept: boolean };

// `density`: the pixels of the screen for one point.
export type Panel = { width: number; height: number; phone?: boolean; density?: number };

export type FromGate =
  | { type: 'state'; state: BrowserState }
  | { type: 'frame'; n: number; width: number; height: number }
  | { type: 'cursor'; x: number; y: number; press: boolean }
  | { type: 'last'; state: BrowserState }
  | { type: 'beat' };

export type ToGate =
  | { type: 'watch'; on: boolean; panel?: Panel }
  | { type: 'ack'; n: number }
  | { type: 'take'; screen: string; panel?: Panel }
  | { type: 'give'; screen: string }
  | { type: 'here'; screen: string }
  | { type: 'input'; screen: string; events: Input[] }
  | { type: 'beat' };

export type Packet<Head> = { head: Head; body: Uint8Array };
const EMPTY = new Uint8Array(0);
const PACKET_MAX = 8_000_000;

export function pack(head: FromGate | ToGate, body: Uint8Array = EMPTY): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(head));
  const out = new Uint8Array(8 + text.length + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, text.length);
  view.setUint32(4, body.length);
  out.set(text, 8);
  out.set(body, 8 + text.length);
  return out;
}

// The packets of a stream, whatever the pieces it comes in; one past PACKET_MAX is not one of ours.
export function unpacker<Head>(): (chunk: Uint8Array) => Packet<Head>[] {
  let kept: Uint8Array = EMPTY;
  return (chunk) => {
    if (kept.length) {
      const joined = new Uint8Array(kept.length + chunk.length);
      joined.set(kept);
      joined.set(chunk, kept.length);
      kept = joined;
    } else kept = chunk;
    const packets: Packet<Head>[] = [];
    while (kept.length >= 8) {
      const view = new DataView(kept.buffer, kept.byteOffset, kept.byteLength);
      const [head, body] = [view.getUint32(0), view.getUint32(4)];
      if (head + body > PACKET_MAX) throw new Error('not a packet of the browser');
      const end = 8 + head + body;
      if (kept.length < end) break;
      packets.push({ head: JSON.parse(new TextDecoder().decode(kept.subarray(8, 8 + head))) as Head, body: kept.slice(8 + head, end) });
      kept = kept.subarray(end);
    }
    return packets;
  };
}
