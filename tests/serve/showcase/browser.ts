// omac — `node tests/serve/showcase/browser.ts WORK STATE_DIR AT`: the browser of one of Acme's agents, without an agent nor a
// browser. It stands where the gate of the real one does (packages/code/core/browserGate.ts): it names its socket in the
// task's proof folder and speaks the same packets, always the same page (shots/). It ends with the isolated omac.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pack, unpacker, type BrowserState, type ToGate } from '@omac/code/browserWire.ts';
import { ACME } from './world.ts';

const [given, state, moment] = process.argv.slice(2);
const { agent, shot, url, title, cursor, history } = ACME.browser;
const row = fs.readFileSync(path.join(import.meta.dirname, 'state/tasks.tsv'), 'utf8').split('\n').map((line) => line.split('\t')).find((cells) => cells[7] === agent)!;
const task = row[3].replace('@WORK@', fs.realpathSync(given));
const folder = path.join(state, 'proof', task.replace(/^\/+/, '').replace(/[/:]/g, '-'), '.browser');
const page = fs.readFileSync(path.join(import.meta.dirname, 'shots', shot));
// The page's own size: its image is twice that, as on a dense screen.
const size = { width: 1000, height: 1117 };
const gestures = history.map(({ ago, kind, name }) => ({ at: (Number(moment) - ago) * 1000, kind, name, by: 'agent' as const }));
const shown: BrowserState = { live: 'open', url, title, who: 'agent', screen: '', noHand: '', doing: gestures.at(-1)!, history: gestures, size, at: Number(moment) * 1000 };

fs.mkdirSync(folder, { recursive: true });
const socket = path.join(given, 'browser.sock');
net.createServer((line) => {
  const packets = unpacker<ToGate>();
  line.on('error', () => undefined);
  // Said again and again: a screen that comes later is told only what comes next.
  const pointing = setInterval(() => line.write(pack({ type: 'cursor', ...cursor, press: false })), 500);
  line.on('close', () => clearInterval(pointing));
  line.write(pack({ type: 'state', state: shown }));
  line.on('data', (chunk) => {
    for (const { head } of packets(chunk)) {
      if (head.type === 'beat') line.write(pack({ type: 'beat' }));
      if (head.type !== 'watch' || !head.on) continue;
      line.write(pack({ type: 'frame', n: 1, ...size }, page));
    }
  });
}).listen(socket, () => fs.writeFileSync(path.join(folder, 'gate.json'), JSON.stringify({ socket, pid: process.pid })));
