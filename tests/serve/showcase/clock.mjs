// omac — loaded by every node of the captures' cockpit (isolated_clock, tests/serve/isolated.sh): the date is moved by
// ACME_CLOCK_SHIFT seconds, so each run starts at the same moment. It still goes forward: a stopped one would hold every
// lock and cache that waits for a delay.
const shift = Number(process.env.ACME_CLOCK_SHIFT ?? 0) * 1000;
if (shift) {
  const RealDate = Date;
  globalThis.Date = class Date extends RealDate {
    constructor(...args) {
      if (args.length) super(...args);
      else super(RealDate.now() + shift);
    }
    static now() {
      return RealDate.now() + shift;
    }
  };
}
