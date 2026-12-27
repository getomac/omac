// omac — when the page of a task's agent is shown sharp (#2079): Chrome's live image has one pixel per point, soft on a dense
// screen, so a page that stopped moving is pictured once more at the screen's own density. This decides, over a clock given
// to it, what becomes of each live image and when the sharp one is taken; browserGate.ts takes it, browserPage.ts does it.

export const STILL_MS = 300;
// A change alone (a blinking caret) over a sharp image waits for the next sharp one, this far apart at least.
export const SHARP_GAP_MS = 1000;
export const ALONE_MS = 150;
// A capture makes Chrome give one or two live images of its own.
export const ECHO_MS = 400;
export const DENSITY_MAX = 2;

type Size = { width: number; height: number };

// One pixel of the image for one of the screen, where the panel shows PAGE whole.
export function sharpScale(page: Size, panel: Size & { density?: number }): number {
  const shown = Math.min(panel.width / page.width, panel.height / page.height);
  return Math.min(DENSITY_MAX, shown * Math.min(DENSITY_MAX, panel.density ?? 1));
}

export class Sharp {
  private sharp = false;
  private taking = false;
  private live: Buffer | null = null;
  // The live image of what the sharp one shows.
  private base: Buffer | null = null;
  private liveAt = 0;
  private waits = false;
  private takenAt = -Infinity;
  private moves = 0;

  reset() {
    Object.assign(this, { sharp: false, taking: false, live: null, base: null, waits: false, takenAt: -Infinity, moves: 0 });
  }

  // A live image: true when it is to be shown now. HURRY: the user has just acted, what they did shows at once.
  heard(jpeg: Buffer, now: number, hurry: boolean): boolean {
    if ((this.sharp || this.taking) && this.base?.equals(jpeg)) {
      this.live = jpeg;
      this.waits = false;
      return false;
    }
    this.moves = now - this.liveAt < ALONE_MS ? this.moves + 1 : 1;
    this.live = jpeg;
    this.liveAt = now;
    this.waits = true;
    if (this.taking || (this.sharp && !hurry && (this.moves < 2 || now - this.takenAt < ECHO_MS))) return false;
    this.sharp = false;
    return true;
  }

  resized(now: number) {
    if (!this.live) return;
    Object.assign(this, { sharp: false, base: null, waits: true, liveAt: now });
  }

  // When the sharp image is due, null when there is nothing to take.
  due(): number | null {
    if (!this.waits || this.taking) return null;
    return Math.max(this.liveAt + (this.sharp ? ALONE_MS : STILL_MS), this.takenAt + SHARP_GAP_MS);
  }

  starts() {
    this.taking = true;
    this.waits = false;
    this.base = this.live;
  }

  // Not taken (a call of the agent came, the page is too busy): still due.
  ends(taken: boolean, now: number) {
    this.taking = false;
    this.takenAt = now;
    if (taken) this.sharp = true;
    else this.waits = true;
  }
}
