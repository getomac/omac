// omac — real-server captures of the cockpit's key screens, phone and wide, with their overflow checks.
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { DatabaseSync } = require("node:sqlite");

const options = { only: "", inject: "", output: "" };
for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg === "--only" || arg === "--inject") options[arg.slice(2)] = process.argv[++i];
  else if (!options.output && !arg.startsWith("--")) options.output = arg;
  else throw new Error(`Unknown argument: ${arg}`);
}
if (!options.output || !process.env.OMAC_CAPTURE_URL || !process.env.OMAC_CAPTURE_WORK) {
  throw new Error("Run tests/serve/capture.sh [--only phone/chat] [--inject CSS] OUTPUT");
}

// With --showcase, the moment the fictional company Acme stands at (capture.sh): the page's clock is stopped there.
const showcase = Number(process.env.OMAC_CAPTURE_SHOWCASE || 0);
const devices = {
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  desktop: showcase ? { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
};
const THEMES = { dark: "void", light: "indigo-light" };
const work = process.env.OMAC_CAPTURE_WORK;
const stateDir = path.join(process.env.XDG_STATE_HOME, "omac");
const askingCard = `${work}/asking`;
// The key screens: the agents, a task's conversation (with a batch), its card, the thumbnail of a
// capture the agent handed over in it and the image viewer it opens, the Dashboard, the settings, the Inbox, To do, the Journal,
// Machines, the Backlog, a project's page and the page of the projects, the Agents, its New agent screen; a folder's page on
// its connectors by metier, Settings › Metiers and Routines, one opened (#1517).
const scenes = require("./showcase/scenes.cjs");
const cockpitViews = {
  chat: { params: { view: "agents", card: askingCard }, ready: "#conversation .j-row", chat: true },
  card: { params: { view: "agents", card: askingCard }, ready: "#conversation .j-row" },
  thumbnail: { params: { view: "agents", card: askingCard }, ready: "#conversation .image-strip-thumb", attached: true, scroll: true, timeout: 20000 },
  viewer: { params: { view: "agents", card: askingCard }, ready: "#conversation .image-strip-thumb", attached: true, timeout: 20000, open: ".lightbox .lightbox-image img" },
  start: { params: { view: "dashboard" }, ready: "#list .cc-kpi" },
  settings: { params: { view: "settings", card: "settings|notifications" }, ready: scenes.NOTIFICATIONS, timeout: 20000 },
  inbox: { params: { view: "messages" }, ready: "#list .mail-folders" },
  todo: { params: { view: "todo" }, ready: "#list .todo-hello" },
  journal: { params: { view: "journal" }, ready: "#list .jt-row", timeout: 20000 },
  machines: { params: { view: "machines" }, ready: "#list .mc-card", timeout: 20000 },
  backlog: { params: { view: "backlog" }, ready: "#list .card", timeout: 20000 },
  project: { params: { card: "settings|project|cockpit" }, ready: ".project-nav", timeout: 20000 },
  "folder-project": { params: { card: "settings|project|La Boutique Éphémère et ses agences régionales" }, ready: ".project-nav", timeout: 20000, click: ".project-connectors-row", open: ".project-connectors-lines" },
  projects: { params: { card: "settings|projects" }, ready: ".projects-home .card", timeout: 20000 },
  metiers: { params: { view: "settings", card: "settings|metiers" }, ready: "#detail .metier-row", timeout: 20000, open: "#detail .metier-editor" },
  routines: { params: { view: "settings", card: "settings|routines" }, ready: "#detail .routine-line", timeout: 20000, open: "#detail .routine-detail" },
  agents: { params: { view: "agents" }, ready: "#list .tower-list" },
  watch: { params: { view: "agents", card: askingCard }, ready: "#detail .watch-toggle", attached: true, click: "#detail .watch-toggle", open: "#detail .watch-pop .watch-panel", timeout: 20000 },
  "new-agent": { params: { view: "agents" }, ready: '#list .agents-new-wrap [role="menuitem"]:nth-child(2)', attached: true, open: "#detail .new-metier.write", pick: ':nth-match(#detail .new-metier, 2)' },
  artifact: { params: { view: "agents", card: askingCard }, ready: "#conversation .artifact-card:not(:disabled)", attached: true, timeout: 20000, open: ".ctx-body.artifacts .artifact-page", artifact: true },
};
const views = showcase ? scenes(work) : cockpitViews;
const captures = Object.keys(devices).flatMap((device) => Object.keys(views).filter((view) => (views[view].devices ?? [device]).includes(device))
  .flatMap((view) => (showcase ? views[view].themes ?? Object.keys(THEMES) : [""]).map((theme) => ({ device, view, theme, name: [device, view, theme].filter(Boolean).join("/") }))))
  .filter(({ name }) => !options.only || name === options.only || name.startsWith(`${options.only}/`));
if (!captures.length) throw new Error(`Unknown capture: ${options.only}`);

const baseURL = new URL(process.env.OMAC_CAPTURE_URL);
const token = new URLSearchParams(baseURL.hash.slice(1)).get("token");
const clean = (value) => String(value).split(token || "#token-not-set#").join("[token]");
const columns = ["ready", "errors", "startup", "page", "containers", "elements", "composer"];

// A batch of tasks on the chat's task (#1253): two issues done, one blocked on a question, one in progress, two to do.
let batchBacklog = null;
async function writeBatch(on) {
  const { put } = await import(path.join(__dirname, "..", "..", "packages", "base", "core", "put.ts"));
  const { domainText } = await import(path.join(__dirname, "..", "..", "packages", "base", "core", "store.ts"));
  const base = new DatabaseSync(path.join(stateDir, "omac.db"));
  const root = `${work}/project`;
  const items = [
    ["191", "done", "", "4f1c2a9e7b", "The question card keeps the branch on one line and folds the PR title under it.", "", "Keep the cockpit readable when an agent asks a question"],
    ["192", "done", "", "9a03d6c1f2", "The quick replies wrap on a phone instead of scrolling sideways.", "", "Wrap the quick replies on a phone"],
    ["193", "blocked", "", "", "", JSON.stringify({ text: "The long titles come from two places. Should the card clip the GitHub title or the branch name first?", options: ["The branch name", "The GitHub title"], by: "agent" }), "Clip long titles on the card"],
    ["194", "doing", "", "", "", "", "Show the agent's pace under its name"],
    ["195", "todo", "193", "", "", "", "Use the clipped title in the notifications"],
    ["196", "todo", "", "", "", "", "Keep the composer above the phone keyboard"],
  ];
  try {
    base.exec("PRAGMA busy_timeout = 5000");
    base.prepare("DELETE FROM issue_groups WHERE root = ? AND primary_number = '191'").run(root);
    if (batchBacklog !== null) put(stateDir, "backlog", batchBacklog, Date.now() / 1000, "capture");
    batchBacklog = null;
    if (!on) return;
    batchBacklog = domainText(stateDir, "backlog");
    const ago = new Date(Date.now() - 86400000).toISOString();
    put(stateDir, "backlog", batchBacklog + items.filter(([number]) => number !== "191").map(([number, , , , , , title]) => ["cockpit", root, number, title, "-", "-", "0", "1", "-", ago].join("\t") + "\n").join(""), Date.now() / 1000, "capture");
    const now = Math.floor(Date.now() / 1000);
    items.forEach(([number, state, after, head, summary, question], position) => {
      base.prepare("INSERT INTO issue_groups (root, number, primary_number, position, action, branch, path, kind, state, after, head, summary, question, at) VALUES (?, ?, '191', ?, 'capture', ?, ?, 'batch', ?, ?, ?, ?, ?, ?)")
        .run(root, number, position, "191-batch", askingCard, state, after, head, summary, question, now - 600 + position * 60);
    });
  } finally {
    base.close();
  }
}

// Run in the page: checking document.scrollWidth alone misses fixed-layout overflows.
function geometry({ phone, chat, width }) {
  const checks = {};
  const check = (name, failures) => { checks[name] = { ok: failures.length === 0, details: failures }; };
  const visible = (el) => {
    if (!el || !el.getClientRects().length) return false;
    const style = getComputedStyle(el), rect = el.getBoundingClientRect();
    return style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0;
  };
  const inside = (el) => {
    if (!visible(el)) return false;
    const r = el.getBoundingClientRect();
    return r.left >= -1 && r.top >= -1 && r.right <= Math.min(innerWidth, width) + 1 && r.bottom <= innerHeight + 1;
  };
  const label = (el) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : "") +
    (typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).join(".")}` : "");
  const theme = document.documentElement.dataset.theme;
  const background = theme === "latte"
    ? innerWidth >= 900 ? "rgb(220, 224, 232)" : "rgb(230, 233, 239)"
    : theme === "indigo-light"
    ? innerWidth >= 900 ? "rgb(236, 238, 241)" : "rgb(255, 255, 255)"
    : innerWidth >= 900 ? "rgb(20, 21, 24)" : "rgb(25, 26, 30)";
  check("startup", [
    ...(document.querySelector("#splash") ? ["Splash still in the DOM"] : []),
    ...(getComputedStyle(document.body).backgroundColor !== background ?
      [`Body background is ${getComputedStyle(document.body).backgroundColor}, expected ${background}`] : []),
    ...(!visible(document.querySelector("#app")) ? ["The app is not visible"] : []),
  ]);
  // A mobile layout viewport widens to fit an overflowing page: compare with the device width.
  if (phone) {
    check("page", [
      ...(innerWidth !== width ? [`Layout viewport widened to ${innerWidth}, expected ${width}`] : []),
      ...[document.documentElement, document.body]
        .filter((el) => el.scrollWidth > width)
        .map((el) => `${label(el)} scrollWidth=${el.scrollWidth} > viewport=${width}`),
    ]);
  }
  const containers = [...document.querySelectorAll("#app, #main, #list, #detail, #detail .scroll, #conversation")];
  check("containers", containers.filter(visible).filter((el) => el.scrollWidth > el.clientWidth + 1)
    .map((el) => `${label(el)} scrollWidth=${el.scrollWidth} > clientWidth=${el.clientWidth}`));
  if (phone) {
    const sideways = "#tabs, .tabs, .open-tabs, .project-nav, .columns, .md-table, .console, .composer .quick, .mail-folders, .actions, .env-text, pre";
    check("elements", [...document.querySelectorAll("#app, #app *")]
      .filter(visible).filter((el) => !el.closest(sideways))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.right > width + 1 || r.left < -1;
      }).map((el) => {
        const r = el.getBoundingClientRect();
        return `${label(el)} left=${r.left.toFixed(1)} right=${r.right.toFixed(1)} viewport=${width}`;
      }));
  }
  if (chat) {
    const field = document.querySelector("textarea#draft");
    const failures = [];
    if (!inside(field)) failures.push("Composer textarea is hidden or outside the viewport");
    if (visible(field)) {
      const r = field.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!top || !top.closest(".composer")) failures.push("Composer textarea is covered at its centre");
    }
    check("composer", failures);
  }
  return checks;
}

// The artifact the chat's call wrote (#1335): two versions of a page, kept as packages/conversation/core/artifacts.ts keeps them.
const AUDIT = (version, rows) => `<!doctype html><html><head><style>
body { font: 15px/1.55 system-ui, sans-serif; margin: 0; padding: 28px; color: #1d2433; background: #f6f7fb; }
h1 { font-size: 22px; margin: 0 0 4px; } p { color: #687089; margin: 0 0 20px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
.tile { background: #fff; border-radius: 12px; padding: 14px 16px; box-shadow: 0 0 0 1px #e3e6ef; } .tile b { display: block; font-size: 24px; }
</style></head><body><h1>Layout audit</h1><p>Version ${version}: the screens checked on a phone and wide.</p><div class="grid">${rows}</div></body></html>`;
async function writeArtifact(on) {
  const base = new DatabaseSync(path.join(stateDir, "omac.db"));
  const folder = path.join(stateDir, "artifacts", "1");
  try {
    base.exec("PRAGMA busy_timeout = 5000");
    base.exec("DELETE FROM artifact_versions; DELETE FROM artifacts");
    await fs.rm(folder, { recursive: true, force: true });
    if (!on) return;
    await fs.mkdir(folder, { recursive: true });
    const now = Math.floor(Date.now() / 1000);
    const tile = (value, label) => `<div class="tile"><b>${value}</b>${label}</div>`;
    await fs.writeFile(path.join(folder, "v1-layout-audit.html"), AUDIT(1, tile("4", "screens") + tile("2", "overflows")));
    await fs.writeFile(path.join(folder, "v2-layout-audit.html"), AUDIT(2, tile("6", "screens") + tile("0", "overflows") + tile("2", "fixed")));
    base.prepare("INSERT INTO artifacts (id, root, path, name, kind, created, updated) VALUES (1, ?, ?, 'Layout audit', 'html', ?, ?)").run(`${work}/project`, askingCard, now - 900, now - 60);
    base.prepare("INSERT INTO artifact_versions (artifact, version, kind, file, size, at) VALUES (1, 1, 'html', 'v1-layout-audit.html', 600, ?), (1, 2, 'html', 'v2-layout-audit.html', 700, ?)").run(now - 900, now - 60);
  } finally {
    base.close();
  }
}

// The start box's options and Start answered here: the fixture projects are no repositories.
async function routeStart(page) {
  await page.route("**/api/act", (route) => {
    const call = route.request().postDataJSON();
    if (call?.verb !== "start-options") return route.fallback();
    return route.fulfill({ json: { ok: true, output: ["env\tlocal\tdocker\t1", "agent\tclaude\t\t1", "base\tmain\t\t1", "mode:claude\tcode\t\t1", "mode:claude\tplan-code\t\t",
      "metier\tcode\tDevelops, fixes or reviews a project's code, tests included\t\tomac\t", "metier\tdesigner\tDesigns, critiques or redoes a project's screens, in its identity, with screenshots\t\tomac\topus",
      "metier\tseo\tAudits a site's organic search and proposes prioritised fixes\t\tomac\t", "metier\tads\tAudits the client's Google Ads campaigns and conversions\t\tproject\t"].join("\n") } });
  });
}

const toNotifications = (page) => page.locator(scenes.NOTIFICATIONS).last().evaluate((title) => title.scrollIntoView({ block: "start" }));

// Until the page is done reading (no request but its streams under way, nothing said to be loading, the cockpit reached) and
// has stayed the same for a second and a half: its steps, threads and captures come after it opens.
async function settled(page, asking) {
  let same = 0;
  for (let before = null, tries = 0; same < 6; tries++) {
    if (tries > 120) throw new Error(`The page never settled; still asked for: ${[...asking].map((request) => clean(request.url())).join(", ") || "nothing"}`);
    await page.waitForTimeout(250);
    const busy = asking.size > 0 || await page.locator('#app [aria-busy="true"]:visible, #link-pill:visible, [class*="skeleton"]:visible').count() > 0;
    const now = await page.locator("#app").innerHTML();
    same = !busy && now === before ? same + 1 : 0;
    before = now;
  }
}

async function capture(browser, spec) {
  const started = Date.now();
  const view = views[spec.view];
  const result = { ...spec, file: spec.name.replaceAll("/", "-") + ".png", checks: {}, errors: [] };
  const context = await browser.newContext({ ...devices[spec.device], reducedMotion: "reduce", ...(showcase && { timezoneId: "UTC", locale: process.env.OMAC_LANG === "fr" ? "fr-FR" : "en-US" }) });
  if (showcase) {
    await context.addInitScript((theme) => localStorage.setItem("omac.theme", theme), THEMES[spec.theme]);
  }
  const page = await context.newPage();
  if (showcase) {
    await page.clock.setFixedTime(showcase * 1000);
    // The one reading of the machine that takes the captures: calm, whatever its load, so its dot is never in the images.
    await page.route("**/api/health", async (route) => {
      const answer = await route.fetch();
      await route.fulfill({ response: answer, body: (await answer.text()).replace(/"level":\s*"(warn|bad)"/g, '"level":"ok"') });
    });
  }
  page.setDefaultTimeout(10000);
  page.on("console", (message) => { if (message.type() === "error") result.errors.push(`console.error: ${clean(message.text())}`); });
  page.on("pageerror", (error) => result.errors.push(`pageerror: ${clean(error.message)}`));
  // The browser aborts an SSE stream (/api/events, /api/chat) when it reconnects or the app closes it; any other failure counts.
  page.on("requestfailed", (request) => {
    if (request.failure()?.errorText === "net::ERR_ABORTED" && request.resourceType() === "eventsource") return;
    result.errors.push(`requestfailed: ${clean(request.url())}: ${request.failure()?.errorText}`);
  });
  const asking = new Set();
  const streams = /\/api\/(events|chat|task-browser)\b/;
  page.on("request", (request) => { if (["fetch", "xhr"].includes(request.resourceType()) && !streams.test(request.url())) asking.add(request); });
  for (const over of ["requestfinished", "requestfailed"]) page.on(over, (request) => asking.delete(request));
  page.on("response", (response) => {
    if (new URL(response.url()).origin === baseURL.origin && response.status() >= 400) result.errors.push(`HTTP ${response.status()}: ${clean(response.url())}`);
  });
  try {
    if (view.chat) await writeBatch(true);
    if (view.artifact) await writeArtifact(true);
    if (spec.view === "start" || spec.view === "new-agent") await routeStart(page);
    const url = new URL(baseURL);
    const params = new URLSearchParams(url.hash.slice(1));
    for (const [key, value] of Object.entries(view.params ?? {})) params.set(key, value);
    url.hash = params.toString();
    if (view.path) [url.pathname, url.search] = view.path.split("?");
    // SSE never becomes networkidle: wait for the splash to go, then for the screen.
    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    await page.locator("#splash").waitFor({ state: "detached" });
    await page.locator(view.ready).first().waitFor({ state: view.attached ? "attached" : "visible", timeout: view.timeout });
    if (view.chat) await page.locator("#detail .batch .batch-item.blocked").waitFor({ state: "visible" });
    if (spec.view === "card" && spec.device === "phone") await page.locator("#detail button.more").click();
    if (showcase) {
      for (const target of view.press?.[spec.device] ?? []) await page.locator(target).first().click();
      if (view.open) await page.locator(view.open).first().waitFor({ state: "visible" });
    }
    if (view.scroll) {
      await page.locator(view.ready).first().evaluate((thumb) => thumb.scrollIntoView({ block: "center" }));
      await page.locator(`${view.ready} img`).first().evaluate((image) => image.complete || new Promise((done) => image.addEventListener("load", done, { once: true })));
    }
    if (view.open && !showcase) {
      await page.locator(view.click ?? view.ready).first().evaluate((thumb) => thumb.click());
      await page.locator(view.open).waitFor({ state: "visible" });
      await page.locator(view.open).evaluate((image) => image.tagName !== "IMG" || image.complete || new Promise((done) => image.addEventListener("load", done, { once: true })));
    }
    if (view.pick) await page.locator(view.pick).click();
    if (spec.view === "settings") await toNotifications(page);
    if (view.images) await page.locator(view.ready).evaluateAll((images) => Promise.all(images.map((image) => image.decode())));
    if (options.inject) await page.addStyleTag({ content: options.inject });
    await page.evaluate(() => document.fonts.ready);
    await (showcase ? settled(page, asking) : page.waitForTimeout(300));
    if (showcase && spec.view === "settings") await toNotifications(page);
    result.checks = await page.evaluate(geometry, { phone: spec.device === "phone", chat: !!view.chat, width: devices[spec.device].viewport.width });
    result.checks.ready = { ok: true, details: [] };
  } catch (error) {
    result.checks.ready = { ok: false, details: [clean(error.message)] };
  }
  try {
    await page.screenshot({ path: path.join(options.output, result.file), animations: "disabled" });
  } catch (error) {
    result.checks.ready = { ok: false, details: [...(result.checks.ready?.details || []), `Screenshot: ${clean(error.message)}`] };
    result.file = null;
  }
  if (view.chat) await writeBatch(false);
  if (view.artifact) await writeArtifact(false);
  page.removeAllListeners();
  result.checks.errors = { ok: result.errors.length === 0, details: result.errors };
  await context.close();
  result.durationMs = Date.now() - started;
  return result;
}

// The images of docs/images among those taken, under the names they have there.
async function readmeImages(results) {
  const folder = path.join(options.output, "readme");
  for (const { name, file } of results) {
    if (!file || !scenes.README[name]) continue;
    await fs.mkdir(folder, { recursive: true });
    await fs.copyFile(path.join(options.output, file), path.join(folder, scenes.README[name]));
  }
}

const escapeHTML = (text) => String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const passed = (result) => Object.values(result.checks).every((check) => check.ok);
async function reports(results, started, fatal) {
  const durationMs = Date.now() - started;
  const ok = !fatal && results.length === captures.length && results.every(passed);
  await fs.writeFile(path.join(options.output, "report.json"), JSON.stringify({ ok, durationMs, fatal, captures: results }, null, 2) + "\n");
  const mark = (check) => check ? (check.ok ? "✅" : "❌") : "—";
  const lines = ["## Cockpit captures", "", `${ok ? "✅ Passed" : "❌ Failed"} in ${(durationMs / 1000).toFixed(1)} s.`, "",
    `| Capture | ${columns.join(" | ")} | Duration |`,
    `| --- | ${columns.map(() => "---").join(" | ")} | --- |`,
    ...results.map((r) => `| ${r.name} | ${columns.map((key) => mark(r.checks[key])).join(" | ")} | ${(r.durationMs / 1000).toFixed(1)} s |`), "",
    "Open index.html to compare the PNGs side by side.", ""];
  if (fatal) lines.push(`Runner error: ${fatal}`, "");
  for (const r of results) for (const [name, check] of Object.entries(r.checks)) {
    if (!check.ok) lines.push(`### ${r.name}: ${name}`, "", "```text", ...check.details, "```", "");
  }
  await fs.writeFile(path.join(options.output, "report.md"), lines.join("\n"));
  const figures = Object.keys(views).map((view) => {
    const matching = results.filter((r) => r.view === view);
    if (!matching.length) return "";
    return `<section><h2>${view}</h2><div class="pair">${matching.map((r) => `<figure><figcaption>${escapeHTML(r.name)} ${passed(r) ? "✅" : "❌"}</figcaption>${r.file ? `<a href="${r.file}"><img src="${r.file}" alt="${escapeHTML(r.name)}"></a>` : "<p>No screenshot</p>"}</figure>`).join("")}</div></section>`;
  }).join("\n");
  await fs.writeFile(path.join(options.output, "index.html"), `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cockpit captures</title><style>
body{background:#0b0c0e;color:#eee;font:16px system-ui;margin:24px}a{color:#aaf}
.pair{display:flex;gap:24px;align-items:flex-start;overflow-x:auto}figure{margin:0;flex:none}figcaption{margin-bottom:8px}
img{display:block;max-width:100%;width:auto;max-height:800px}pre{white-space:pre-wrap;overflow-wrap:anywhere}
</style><h1>Cockpit captures — ${ok ? "passed" : "failed"}</h1><p><a href="report.json">JSON report</a> · <a href="report.md">Markdown report</a></p>
${figures}<h2>Checks</h2><pre>${escapeHTML(lines.join("\n"))}</pre></html>\n`);
  console.log(lines.join("\n"));
  return ok;
}

(async () => {
  const started = Date.now(), results = [];
  let browser, fatal = null;
  await fs.mkdir(options.output, { recursive: true });
  try {
    const executable = process.env.OMAC_CAPTURE_BROWSER;
    const launch = !executable ? { channel: "chrome" } : executable === "chromium" ? {} : { executablePath: executable };
    browser = await chromium.launch({ ...launch, headless: true });
    for (const spec of captures) {
      const first = await capture(browser, spec);
      // A busy machine can answer a scene too late: it gets a second try.
      results.push(showcase && !passed(first) ? await capture(browser, spec) : first);
    }
    if (showcase) await readmeImages(results);
  } catch (error) {
    fatal = clean(error.stack || error.message);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
  process.exitCode = await reports(results, started, fatal) ? 0 : 1;
})().catch((error) => { console.error(clean(error.stack || error.message)); process.exitCode = 1; });
