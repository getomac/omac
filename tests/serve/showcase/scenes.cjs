// omac — the scenes of the README and the landing page (tests/serve/capture.sh --showcase), on the fictional company Acme
// (world.ts): what to open, what tells that it is there, and on which devices. `press` is what is
// clicked first, one after the other, by device; `open`, what it shows. Taken by capture.cjs, each in the dark and the light theme.
const NOTIFICATIONS = '#detail :is(h2, h3):text-is("Notifications")';
module.exports = (work) => {
  const task = (project, folder) => ({ view: "agents", card: `${work}/home/.omac/worktrees/${project}/${folder}` });
  const coupons = task("acme-shop", "128-coupon-codes-at-checkout");
  return {
    agents: { params: { view: "agents" }, ready: "#list .tower-list" },
    todo: { params: { view: "todo" }, ready: "#list .todo-hello", press: { phone: ["#list >> text=Lazy-load product images"] }, open: ".merge-prop" },
    conversation: { params: coupons, ready: "#conversation .image-strip-thumb img", images: true },
    diff: { params: coupons, ready: ".ctx-tabs", press: { desktop: ['.tk-lay [data-lay="14"]', ".ctx-tabs >> text=/^Diff/", ".dv-line >> text=total.ts", ".dv-line >> text=coupon.ts"] }, open: ".dv-row.add", devices: ["desktop"] },
    browser: { params: task("acme-shop", "134-delivery-dates-on-the-product-page"), ready: ".ctx-tabs", press: { desktop: [".ctx-tabs >> text=/^(Browser|Navigateur)/"] }, open: ".nb-agent .nb-cursor", devices: ["desktop"] },
    question: { params: task("acme-mobile", "45-sign-in-with-a-passkey"), ready: "#conversation .j-row" },
    companion: { path: "/agents?item=home:Acme%20Shop&thread=acme-thread-sale", ready: ".th-card", open: ".th-steps >> nth=1", devices: ["desktop"] },
    // Not a scene: the third image of the README.
    settings: { params: { view: "settings", card: "settings|notifications" }, ready: NOTIFICATIONS, timeout: 20000, devices: ["phone"], themes: ["dark"] },
  };
};
module.exports.NOTIFICATIONS = NOTIFICATIONS;
// The images of docs/images, by the scene they show.
module.exports.README = { "desktop/agents/dark": "desktop-agents.png", "phone/question/dark": "phone-chat.png", "phone/settings/dark": "phone-settings-notifications.png" };
