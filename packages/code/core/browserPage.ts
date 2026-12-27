// omac — the page the browser of a task's agent holds (#2071), seen and driven from inside the browser's own MCP process:
// Playwright calls the default export with each tab it opens (--init-page, packages/code/lib/browser-server). The image and
// the cursor come by a DevTools session on the pipe Playwright already has, opened while someone looks and closed after:
// no debugging port. The gate (browserGate.ts) decides; this only does.

import type { BrowserContext, CDPSession, Dialog, ElementHandle, Page } from 'playwright-core';
import { DENSITY_MAX } from './browserSharp.ts';
import type { BrowserState, Input, Panel } from './browserWire.ts';

const STEP_MS = 5000;
const MEMORY_MS = 15_000;
const BACK_MS = 20_000;
const FRAME_GAP_MS = 40;
const QUALITY = 70;
const SHARP_QUALITY = 85;
const HEAVY_QUALITY = 50;
const SHARP_MS = 1500;
// Under the 8 MB a packet may have (browserWire.ts).
const SHARP_MAX = 6_000_000;
const LAST_QUALITY = 60;
const AGAIN_MS = 1000;
const WORLD = 'omac-cursor';

type Listened = {
  frame(jpeg: Buffer): void;
  cursor(x: number, y: number, press: boolean): void;
  changed(): void;
  // What Playwright is about to write or answer, with what the user typed taken out.
  hide(text: string): string;
  userActs(): boolean;
};

// What the hand needs of Playwright's own tab, which has no public name: without one of them, no hand (noHand).
type Hooked = { context: { redactSecrets(text: string): string }; _requests: unknown[]; _recentEventEntries: unknown[] };
const wrapped = new WeakSet<object>();

function hookOf(page: Page): Hooked | null {
  const inside = page as unknown as Record<symbol, Partial<Hooked> | undefined>;
  const tab = Object.getOwnPropertySymbols(page).map((symbol) => inside[symbol]).find((value) => typeof value?.context?.redactSecrets === 'function');
  return tab && Array.isArray(tab._requests) && Array.isArray(tab._recentEventEntries) && typeof page.clearConsoleMessages === 'function' ? tab as Hooked : null;
}

// In a world of its own beside the page's: it hears where the agent's clicks and fields are, and draws nothing.
const CURSOR_SCRIPT = `(() => {
  const say = (event, x, y, press) => {
    if (typeof __omacCursor !== 'function') return;
    for (let view = window; view !== view.top; view = view.parent) {
      let box;
      try { box = view.frameElement.getBoundingClientRect(); } catch { return; }
      x += box.left; y += box.top;
    }
    __omacCursor(JSON.stringify({ x, y, press }));
  };
  let moved = 0;
  addEventListener('mousemove', (event) => { const now = Date.now(); if (now - moved > 100) { moved = now; say(event, event.clientX, event.clientY, false); } }, { capture: true, passive: true });
  addEventListener('mousedown', (event) => say(event, event.clientX, event.clientY, true), { capture: true, passive: true });
  addEventListener('focusin', (event) => { const box = event.target.getBoundingClientRect?.(); if (box) say(event, box.left + Math.min(box.width / 2, 120), box.top + box.height / 2, false); }, { capture: true, passive: true });
})()`;

const within = <T>(work: Promise<T>, ms = STEP_MS): Promise<T | undefined> => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(resolve, ms, undefined)));
  return Promise.race([work.catch(() => undefined), late]).finally(() => clearTimeout(timer));
};

const liveWidth = ({ width, density = DENSITY_MAX }: Panel) => Math.max(480, Math.round(width * Math.min(DENSITY_MAX, density)));

// What a browser closed at rest finds again (browserGate.ts): in memory only, it holds the sessions of the sites.
export type Kept = Awaited<ReturnType<BrowserContext['storageState']>>;
export type Back = { kept: Kept; url: string; size: { width: number; height: number } | null };

export class PageView {
  private pages: Page[] = [];
  private current: Page | null = null;
  // The window the user's own click opened, shown until the hand goes back.
  private popup: Page | null = null;
  private titles = new WeakMap<Page, string>();
  private sizes = new WeakMap<Page, { width: number; height: number }>();
  private dialog: Dialog | null = null;
  private session: { page: Page; cdp: CDPSession; frame: number | null; ackedAt: number } | null = null;
  private watching: Panel | null = null;
  private attempt = 0;
  private attaching: Promise<void> = Promise.resolve();
  private again: NodeJS.Timeout | null = null;
  private before = new Map<Page, Set<unknown>>();
  private typedIn: ElementHandle[] = [];
  private back: Back | null = null;
  noHand = '';
  private listened: Listened;

  constructor(listened: Listened) {
    this.listened = listened;
  }

  register(page: Page) {
    this.pages.push(page);
    this.current ??= page;
    if (this.listened.userActs()) this.popup = page;
    const tab = hookOf(page);
    this.noHand = tab ? '' : 'unhooked';
    if (tab && !wrapped.has(tab.context)) {
      wrapped.add(tab.context);
      const secrets = tab.context.redactSecrets.bind(tab.context);
      tab.context.redactSecrets = (text) => this.listened.hide(secrets(text));
    }
    const named = () => void page.title().then((title) => {
      this.titles.set(page, title);
      this.listened.changed();
    }, () => undefined);
    page.on('framenavigated', (frame) => frame === page.mainFrame() && this.listened.changed());
    page.on('domcontentloaded', named);
    page.on('load', named);
    page.on('dialog', (dialog) => {
      this.dialog = dialog;
      this.listened.changed();
    });
    (page as unknown as { on(event: string, listener: () => void): void }).on('dialogclosed', () => {
      this.dialog = null;
      this.listened.changed();
    });
    page.on('close', () => {
      const at = this.pages.indexOf(page);
      this.pages.splice(at, 1);
      this.before.delete(page);
      if (this.popup === page) this.popup = null;
      if (this.current === page) this.current = this.pages[Math.min(at, this.pages.length - 1)] ?? null;
      this.dialog = null;
      this.show();
      this.listened.changed();
    });
    this.show();
    this.listened.changed();
  }

  private shown() {
    return this.popup ?? this.current;
  }

  state(): Pick<BrowserState, 'live' | 'url' | 'title' | 'size' | 'dialog'> {
    const page = this.shown();
    return {
      live: page ? 'open' : 'closed',
      url: page?.url() ?? '',
      title: page ? this.titles.get(page) ?? '' : '',
      size: this.size(),
      ...(this.dialog && { dialog: { type: this.dialog.type(), message: this.dialog.message() } }),
    };
  }

  size() {
    const page = this.shown();
    return (page && (page.viewportSize() ?? this.sizes.get(page))) || { width: 1280, height: 720 };
  }

  // The agent's tab, by Playwright's own rule: `new` shows the one just opened, `select` the one of that number.
  agentTab(action: string, index?: number) {
    if (action === 'new') this.current = this.pages.at(-1) ?? null;
    else if (action === 'select' && index !== undefined) this.current = this.pages[index] ?? this.current;
    this.show();
    this.listened.changed();
  }

  watch(panel: Panel | null) {
    const wider = !!panel && !!this.watching && liveWidth(panel) > liveWidth(this.watching) * 1.3;
    this.watching = panel;
    // Nobody looks any more: at once, or a screen that comes right back would find this session and never have its image.
    if (wider || !panel) this.detach();
    this.show();
  }

  private detach() {
    const { session } = this;
    this.attempt++;
    this.session = null;
    if (session) void session.cdp.detach().catch(() => undefined);
  }

  private show() {
    if (this.again) clearTimeout(this.again);
    this.again = null;
    this.attaching = this.attaching.then(() => within(this.attach())).then((done) => {
      if (done || !this.watching) return;
      // A page too busy to answer, or one that changed process meanwhile: tried again while someone looks.
      this.detach();
      this.again ??= setTimeout(() => this.show(), AGAIN_MS).unref();
    });
  }

  private async attach(): Promise<true> {
    const page = this.watching ? this.shown() : null;
    if (page && this.session?.page === page) return true;
    this.detach();
    if (!page || !this.watching) return true;
    const attempt = ++this.attempt;
    const cdp = await page.context().newCDPSession(page);
    // Given up meanwhile.
    if (attempt !== this.attempt || !this.watching) {
      void cdp.detach().catch(() => undefined);
      return true;
    }
    const session = { page, cdp, frame: null as number | null, ackedAt: 0 };
    this.session = session;
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      if (this.session !== session) return;
      session.frame = sessionId;
      this.sizes.set(page, { width: metadata.deviceWidth, height: metadata.deviceHeight });
      this.listened.frame(Buffer.from(data, 'base64'));
    });
    cdp.on('Runtime.bindingCalled', ({ payload }) => {
      const { x, y, press } = JSON.parse(payload) as { x: number; y: number; press: boolean };
      if (!this.listened.userActs()) this.listened.cursor(x, y, press);
    });
    await cdp.send('Page.enable');
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: QUALITY, maxWidth: liveWidth(this.watching), maxHeight: 3200 });
    void this.follow(cdp).catch(() => undefined);
    return true;
  }

  // The agent's cursor: the image never waits for it, a busy page answers late.
  private async follow(cdp: CDPSession) {
    await cdp.send('Runtime.enable');
    await cdp.send('Runtime.addBinding', { name: '__omacCursor', executionContextName: WORLD });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: CURSOR_SCRIPT, worldName: WORLD, runImmediately: true });
  }

  // The image sent was received: Chrome may give the next one. The pace is the slowest link's, never a queue.
  frameTaken() {
    const { session } = this;
    if (!session || session.frame === null) return;
    const sessionId = session.frame;
    session.frame = null;
    const wait = Math.max(0, session.ackedAt + FRAME_GAP_MS - Date.now());
    setTimeout(() => {
      session.ackedAt = Date.now();
      void session.cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
    }, wait);
  }

  async resize(width: number, height: number) {
    const page = this.shown();
    if (page) await within(page.setViewportSize({ width, height }));
    this.listened.changed();
  }

  async act(input: Input) {
    const page = this.shown();
    if (!page) return;
    await within(this.did(page, input));
  }

  private async did(page: Page, input: Input) {
    switch (input.kind) {
      case 'move': return page.mouse.move(input.x, input.y);
      case 'down':
        await page.mouse.move(input.x, input.y);
        return page.mouse.down({ button: input.button, clickCount: input.count });
      case 'up':
        await page.mouse.move(input.x, input.y);
        return page.mouse.up({ button: input.button, clickCount: input.count });
      case 'wheel':
        await page.mouse.move(input.x, input.y);
        return page.mouse.wheel(input.dx, input.dy);
      case 'key': return page.keyboard.press(input.key);
      case 'text': return input.text.length === 1 ? page.keyboard.type(input.text) : page.keyboard.insertText(input.text);
      case 'go':
        if (input.to === 'reload') await page.reload({ waitUntil: 'commit' });
        else if (input.to === 'back') await page.goBack({ waitUntil: 'commit' });
        else await page.goForward({ waitUntil: 'commit' });
        return;
      case 'dialog': {
        const { dialog } = this;
        this.dialog = null;
        if (input.accept) await dialog?.accept();
        else await dialog?.dismiss();
        this.listened.changed();
      }
    }
  }

  // The field the user is typing in, its value read before what follows sends it; the field is remembered for handEnds.
  async field(): Promise<string> {
    const page = this.shown();
    if (!page || this.dialog) return '';
    for (const frame of page.frames()) {
      const handle = await within(frame.evaluateHandle(() => {
        const view = globalThis as any;
        let element = view.document.hasFocus() ? view.document.activeElement : null;
        while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
        const text = element?.tagName === 'TEXTAREA' || element?.isContentEditable
          || (element?.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'color', 'image'].includes(element.type));
        return text ? element : null;
      }), 1000);
      const element = handle?.asElement();
      if (!element) continue;
      this.typedIn.push(element as ElementHandle);
      return (await within(element.evaluate((node: any) => String(node.value ?? node.textContent ?? '')), 1000)) ?? '';
    }
    return '';
  }

  // The field in use, back in sight after the page changed size under it.
  async reveal() {
    for (const frame of this.shown()?.frames() ?? []) {
      await within(frame.evaluate(() => {
        const view = globalThis as any;
        if (view.document.hasFocus() && view.document.activeElement !== view.document.body) view.document.activeElement?.scrollIntoView({ block: 'nearest' });
      }), 1000);
    }
  }

  handStarts() {
    this.before = new Map(this.pages.map((page) => [page, new Set([...(hookOf(page)?._requests ?? []), ...(hookOf(page)?._recentEventEntries ?? [])])]));
  }

  // The hand goes back: the fields the user typed in show dots, for the agent's captures, and what the pages said or asked
  // meanwhile is forgotten: a page may log each key, or send each start of a word, which no comparison would find.
  async handEnds() {
    for (const element of this.typedIn.splice(0)) {
      await within(element.evaluate((node: any) => node.style?.setProperty('-webkit-text-security', 'disc', 'important')), 1000);
      void element.dispose().catch(() => undefined);
    }
    for (const page of this.pages) {
      const kept = this.before.get(page) ?? new Set();
      const tab = hookOf(page);
      for (const list of [tab?._requests, tab?._recentEventEntries]) list?.splice(0, list.length, ...list.filter((one) => kept.has(one)));
      await within(Promise.all([page.clearConsoleMessages(), page.clearPageErrors()]), 1000);
    }
    this.before.clear();
    this.popup = null;
    this.show();
  }

  async picture(): Promise<Buffer | null> {
    const page = this.current;
    if (!page || this.dialog) return null;
    return (await within(this.last(page))) ?? null;
  }

  private async last(page: Page) {
    const cdp = await page.context().newCDPSession(page);
    try {
      return await this.pictured(page, cdp, DENSITY_MAX, LAST_QUALITY);
    } finally {
      void cdp.detach().catch(() => undefined);
    }
  }

  // The sessions of the sites, null when they cannot be read: the browser is then left open.
  async memory(): Promise<Kept | null> {
    const page = this.current;
    if (!page || this.dialog) return null;
    return (await within(page.context().storageState({ indexedDB: true }), MEMORY_MS)) ?? null;
  }

  // The next page that opens is the first of a browser that was closed at rest.
  comesBack(back: Back) {
    this.back = back;
  }

  // Awaited by Playwright before it runs the call that opened PAGE.
  async restore(page: Page) {
    const { back } = this;
    this.back = null;
    if (!back) return;
    await within(page.context().setStorageState(back.kept), MEMORY_MS);
    if (back.size) await within(page.setViewportSize(back.size));
    if (back.url) await within(page.goto(back.url, { waitUntil: 'load', timeout: BACK_MS }), BACK_MS);
  }

  // The page shown, SCALE pixels for a point. The page sees nothing of it: neither its width nor its density changes.
  async sharp(scale: number): Promise<Buffer | null> {
    const { session } = this;
    if (!session || this.dialog) return null;
    const taken = async () => {
      const jpeg = await this.pictured(session.page, session.cdp, scale, SHARP_QUALITY);
      return jpeg.length <= SHARP_MAX ? jpeg : this.pictured(session.page, session.cdp, scale, HEAVY_QUALITY);
    };
    const { width, height } = this.size();
    const jpeg = await within(taken(), SHARP_MS);
    const now = this.size();
    return jpeg && this.session === session && now.width === width && now.height === height ? jpeg : null;
  }

  private async pictured(page: Page, cdp: CDPSession, scale: number, quality: number) {
    const { cssVisualViewport: at } = await cdp.send('Page.getLayoutMetrics');
    const { width, height } = page.viewportSize() ?? this.sizes.get(page) ?? { width: at.clientWidth, height: at.clientHeight };
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality, clip: { x: at.pageX, y: at.pageY, width, height, scale } });
    return Buffer.from(data, 'base64');
  }
}

let opened: (page: Page) => void | Promise<void> = () => undefined;
export function onPage(listen: (page: Page) => void | Promise<void>) {
  opened = listen;
}
export default async ({ page }: { page: Page }) => opened(page);
