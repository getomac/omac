// omac — measure fixture cockpit navigation and synchronous rendering, without a web build.
const fs = require("node:fs/promises");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { chromium } = require("playwright-core");

let runs = 5, output = "";
for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg === "--runs") runs = Number(process.argv[++i]);
  else if (!output && !arg.startsWith("--")) output = arg;
  else throw new Error(`Unknown argument: ${arg}`);
}
if (!Number.isInteger(runs) || runs < 1 || !output || !process.env.OMAC_CAPTURE_URL || !process.env.OMAC_CAPTURE_WORK) {
  throw new Error("Run tests/serve/capture.sh --bench RUNS OUTPUT");
}
const metrics = Object.fromEntries([
  "front_board_ms", "front_detail_ms", "front_list_render_ms", "front_detail_render_ms", "front_list_update_ms",
].map((name) => [name, []]));
const median = (values) => {
  if (!values.length) return "-";
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
  return (sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2).toFixed(3);
};

(async () => {
  const executable = process.env.OMAC_CAPTURE_BROWSER;
  const launch = !executable ? { channel: "chrome" } : executable === "chromium" ? {} : { executablePath: executable };
  const browser = await chromium.launch({ ...launch, headless: true });
  try {
    for (let i = 0; i < runs; i++) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
      try {
        const page = await context.newPage();
        const started = performance.now();
        const url = new URL(process.env.OMAC_CAPTURE_URL);
        const params = new URLSearchParams(url.hash.slice(1));
        params.set("view", "board");
        url.hash = params.toString();
        await page.goto(url.href, { waitUntil: "domcontentloaded" });
        await page.locator("#list .card").first().waitFor({ state: "visible" });
        metrics.front_board_ms.push(performance.now() - started);
        const asking = `${process.env.OMAC_CAPTURE_WORK}/asking`;
        const target = page.locator(`#list .card[data-id=${JSON.stringify(asking)}]`);
        const clicked = performance.now();
        await target.click();
        await page.locator("#detail .head").waitFor({ state: "visible" });
        metrics.front_detail_ms.push(performance.now() - clicked);
        const internal = await page.evaluate(() => {
          const measure = (fn) => {
            const before = performance.now();
            for (let n = 0; n < 20; n++) fn();
            return (performance.now() - before) / 20;
          };
          const bench = window.omacBench;
          if (!bench) return { list: null, detail: null, update: null };
          bench.list();
          return { list: measure(bench.list), detail: measure(bench.detail), update: measure(bench.update) };
        });
        if (internal.list !== null) metrics.front_list_render_ms.push(internal.list);
        if (internal.detail !== null) metrics.front_detail_render_ms.push(internal.detail);
        if (internal.update !== null) metrics.front_list_update_ms.push(internal.update);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  await fs.mkdir(output, { recursive: true });
  const tsv = Object.entries(metrics).map(([name, values]) => `${name}\t${median(values)}\tms\tmedian of ${runs}`).join("\n") + "\n";
  await fs.writeFile(path.join(output, "bench.tsv"), tsv);
  process.stdout.write(tsv);
})().catch((error) => {
  const token = new URLSearchParams(new URL(process.env.OMAC_CAPTURE_URL).hash.slice(1)).get("token");
  console.error(String(error.message).split(token || "#token-not-set#").join("[token]"));
  process.exitCode = 1;
});
