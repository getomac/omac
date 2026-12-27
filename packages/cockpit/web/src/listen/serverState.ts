// What the server holds of the Phonon voice (#1889), one state for every row of Settings › Listen: the voice list sees the
// install the Phonon row started, without reopening the page.
import { createStore } from '../store.ts';
import type { ListenServer } from './phonon.ts';

export const listenServerState = createStore<{ server: ListenServer | null }>({ server: null });

let following: Promise<void> | null = null;

/** Asks ASK, again each second while the voice downloads; a call while it runs joins the same loop. */
export function followListenServer(ask: () => Promise<ListenServer>, wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))): Promise<void> {
  following ??= (async () => {
    try {
      for (;;) {
        const server = await ask();
        listenServerState.set({ server });
        if (server.state !== 'downloading') return;
        await wait(1000);
      }
    } catch {
      // The server did not answer: the rows keep what they show, the next opening asks again.
    } finally {
      following = null;
    }
  })();
  return following;
}
