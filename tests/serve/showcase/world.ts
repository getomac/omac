// omac — the fictional company Acme, what the cockpit of the captures (tests/serve/capture.sh --showcase) and of
// tests/serve/trial.sh --acme shows: its projects, conversations, question, plan, merge card and threads. Data only, tested
// by world.test.ts; fill.ts writes it into an isolated omac. The tasks are in state/tasks.tsv, named here by their agent.
// Every `ago` is in seconds before the moment the world is made for. Nothing here comes from a real conversation.

export type Step = [title: string, doing: string, status: 'completed' | 'in_progress' | 'pending'];
export type Said =
  | { ago: number; you: string; id?: string }
  | { ago: number; says: string }
  // A tool call and its result; without one it is still waited on (a question, a plan, a command that runs).
  | { ago: number; tool: string; input: Record<string, unknown>; result?: string };
export type Choice = { question: string; choices: string[] };

export type World = {
  projects: { label: string; folder: string; icon: string; slot: number }[];
  // By agent, the conversation of a task or a companion.
  conversations: Record<string, Said[]>;
  // By agent, the menu it waits on.
  asks: Record<string, Choice>;
  // By agent, its last report and the images it handed over (shots/).
  reports: Record<string, { ago: number; summary: string; files: string[] }>;
  merge: { ago: number; agent: string; companion: string; why: string; fields: Record<string, string> };
  // What the project's page shows beside the chat: a card answered already, a page the companion wrote.
  decided: { ago: number; why: string; fields: Record<string, string>; result: string };
  artifact: { ago: number; name: string; content: string };
  // The threads of a companion's chat, in the order shown, by the id of the message that opened each.
  threads: { companion: string; ids: string[] };
  browser: { agent: string; shot: string; url: string; title: string; cursor: { x: number; y: number }; history: { ago: number; kind: string; name: string }[] };
};

const you = (ago: number, text: string, id?: string): Said => ({ ago, you: text, ...(id && { id }) });
const says = (ago: number, text: string): Said => ({ ago, says: text });
const runs = (ago: number, command: string, description: string, result?: string): Said => ({ ago, tool: 'Bash', input: { command, description }, ...(result !== undefined && { result }) });
const reads = (ago: number, file: string): Said => ({ ago, tool: 'Read', input: { file_path: file }, result: '1\t…' });
const edits = (ago: number, file: string, from: string, to: string): Said => ({ ago, tool: 'Edit', input: { file_path: file, old_string: from, new_string: to }, result: `The file ${file} has been updated.` });
const steps = (ago: number, list: Step[]): Said => ({ ago, tool: 'TodoWrite', input: { todos: list.map(([content, activeForm, status]) => ({ content, activeForm, status })) }, result: 'Todos have been modified successfully.' });

const COUPON: [string, string][] = [
  ['Read how the total is made', 'Reading the total'],
  ['Validate the coupon', 'Validating the coupon'],
  ['Take the discount off', 'Taking the discount off'],
  ['Show the coupon field', 'Showing the coupon field'],
  ['Check it on a phone', 'Checking it on a phone'],
];
const upTo = (list: [string, string][], done: number): Step[] =>
  list.map(([title, doing], at) => [title, doing, at < done ? 'completed' : at === done ? 'in_progress' : 'pending']);

const PLAN = `## Summary

The cart is kept on the phone and sent again when the network is back. Nothing changes for a customer who stays online.

## Steps

1. Keep the cart on the device

   Write each change to local storage before it goes to the server.

2. Send the changes again

   Replay them in order once the network is back, each one only once.

3. Say it to the customer

   One quiet line above the cart: "Saved on this phone, we will update it when you are back online."

4. Test it in a tunnel

   Add an item, cut the network, change a quantity, come back: the server holds the same cart.
`;

export const ACME: World = {
  projects: [
    { label: 'Acme Shop', folder: 'acme-shop', icon: 'shopping-bag', slot: 0 },
    { label: 'Acme Mobile', folder: 'acme-mobile', icon: 'rocket', slot: 1 },
    { label: 'Acme Docs', folder: 'acme-docs', icon: 'book-open', slot: 2 },
  ],

  conversations: {
    'acme-shop-128': [
      you(1560, 'Customers should be able to use a coupon code at checkout. A valid code takes its discount off the total. An expired one says so under the field and changes nothing.'),
      says(1545, 'I start with how the total is made today, then add the coupon on top of it.'),
      steps(1540, upTo(COUPON, 0)),
      reads(1530, 'src/cart/total.ts'),
      steps(1420, upTo(COUPON, 1)),
      says(1400, 'The total is made in one place, `src/cart/total.ts`. The discount goes there, before shipping, so the cart and the invoice agree.'),
      edits(1180, 'src/checkout/coupon.ts', '', 'export function checkCoupon(code: string, today: Date): CouponAnswer {'),
      steps(1090, upTo(COUPON, 2)),
      edits(960, 'src/cart/total.ts', 'return subtotal(items) + shipping;', 'return subtotal(items) - discount + shipping;'),
      steps(900, upTo(COUPON, 3)),
      edits(720, 'src/checkout/CouponField.tsx', '', 'export function CouponField({ onApply }: Props) {'),
      runs(520, 'npm test -- checkout', 'Run the checkout tests', 'Test Files  4 passed (4)\n     Tests  31 passed (31)'),
      runs(430, 'omac report --summary "Coupon codes work at checkout" --file /tmp/checkout-coupon.png --file /tmp/checkout-expired.png', 'Show the checkout with a coupon', 'reported'),
      says(410, 'Coupon codes work at checkout.\n\n| Code | Cart | Total |\n| --- | --- | --- |\n| `WELCOME10` | €80.00 | €72.00 |\n| `SUMMER25`, expired | €80.00 | €80.00 |\n\nAll 31 checkout tests pass, 6 of them new.'),
      you(180, 'And on a small phone?'),
      says(165, 'On it: I open the checkout at 360 px, the narrowest phone our customers use.'),
      steps(160, upTo(COUPON, 4)),
      runs(130, 'npm run preview -- --width 360', 'Open the checkout on a small phone'),
    ],
    'acme-shop-134': [
      you(1980, 'Show the delivery date on the product page, so customers know when their order arrives before they buy.'),
      says(1965, 'I use the carrier\'s cut-off time: an order placed before 2 pm leaves the same day.'),
      runs(840, 'npm test -- delivery', 'Run the delivery tests', 'Test Files  2 passed (2)\n     Tests  14 passed (14)'),
      steps(800, [['Compute the delivery date', 'Computing the delivery date', 'completed'], ['Show it under the price', 'Showing it under the price', 'completed'], ['Check the page in the browser', 'Checking the page', 'in_progress'], ['Test weekends and holidays', 'Testing weekends', 'pending']]),
      runs(560, 'npm run dev', 'Start the shop', 'Local: http://localhost:5173/'),
      says(60, 'The date shows under the price. I am looking at the page as a customer would, in each colour.'),
      { ago: 12, tool: 'mcp__omac-browser__browser_click', input: { element: 'Add to cart' } },
    ],
    'acme-shop-125': [
      you(5400, 'The product list is slow on a phone. Load the images only when they are about to be seen.'),
      says(5380, 'I load the first row at once, and the others as the customer scrolls.'),
      steps(5300, [['Load images as they come', 'Loading images as they come', 'completed'], ['Keep the page from jumping', 'Keeping the page still', 'completed'], ['Measure on a slow phone', 'Measuring on a slow phone', 'completed']]),
      runs(1500, 'npm test', 'Run the tests', 'Test Files  12 passed (12)\n     Tests  86 passed (86)'),
      says(1340, 'The product list now loads 310 KB of images instead of 4.2 MB. Each image keeps its place, so nothing jumps while scrolling.\n\nAll 86 tests pass. The PR is ready.'),
    ],
    'acme-mobile-45': [
      you(840, 'Let customers sign in with a passkey instead of a password.'),
      says(820, 'Passkeys work on every phone we support. The password stays as a second way in.'),
      reads(700, 'src/account/SignIn.tsx'),
      steps(690, [['Read the sign-in screen', 'Reading the sign-in screen', 'completed'], ['Sign in with a passkey', 'Signing in with a passkey', 'in_progress'], ['Offer it to customers', 'Offering it to customers', 'pending']]),
      edits(520, 'src/account/SignIn.tsx', '', 'const passkey = await Passkey.get({ challenge });'),
      steps(260, [['Read the sign-in screen', 'Reading the sign-in screen', 'completed'], ['Sign in with a passkey', 'Signing in with a passkey', 'completed'], ['Offer it to customers', 'Offering it to customers', 'in_progress']]),
      says(230, 'The sign-in works with a passkey on iPhone and Android. One thing is yours to decide: when we offer it to customers who already have a password.'),
      { ago: 190, tool: 'AskUserQuestion', input: { questions: [{ question: 'Where should the passkey be offered first?', header: 'Passkey', multiSelect: false, options: [
        { label: 'After the next sign-in', description: 'Everyone sees it once, when they already think about their account' },
        { label: 'After an order', description: 'The customer is known, and nothing stands in the way of buying' },
        { label: 'Only in the settings', description: 'Quiet, but few customers will find it' },
      ] }] } },
    ],
    'acme-mobile-42': [
      you(1500, 'When the network drops, the cart is lost. Keep it, and catch up once the customer is back online.'),
      says(1480, 'I read how the cart is saved today, then I propose a plan before I change anything.'),
      reads(1300, 'src/cart/store.ts'),
      { ago: 430, tool: 'ExitPlanMode', input: { plan: PLAN } },
    ],
    'acme-mobile-39': [
      you(7800, 'The order screen stays white in dark mode. Give it the dark colours.'),
      says(1880, 'The order screen follows the phone\'s dark mode. The status colours were too pale on black, so I made them a little stronger.'),
    ],
    'acme-docs-22': [
      you(1740, 'Write a quickstart for the orders API: from an API key to a first order in five minutes.'),
      says(1720, 'I write it as a developer would follow it, and I run each command before it goes on the page.'),
      steps(1700, [['List the steps to an order', 'Listing the steps', 'completed'], ['Write each step', 'Writing each step', 'in_progress'], ['Run every example', 'Running every example', 'pending']]),
      { ago: 670, tool: 'Edit', input: { file_path: 'guides/quickstart.md', old_string: '', new_string: '## 2. Create an order' } },
    ],
    'acme-docs-19': [
      you(9000, 'Some links in the guides lead nowhere. Find them and fix them.'),
      runs(8600, 'npm run check-links', 'Check every link of the guides', '7 broken links in 4 guides'),
      says(5480, 'Seven links were broken in four guides. All of them lead to the right page again, and the link check now runs on every PR.'),
    ],
    'acme-shop-companion': [
      you(9600, 'Should we cache the product list for an hour or for a day?', 'acme-thread-cache'),
      says(9580, 'An hour. Prices change two or three times a day, and a day-old price at checkout costs more trust than the cache saves time.\n\nAn hour already spares nine requests in ten.'),
      you(5480, 'The product list feels slow on a phone. Can you get it fixed?', 'acme-thread-images'),
      says(5470, 'Its images are the cause: 4.2 MB before the first scroll. I give it to an agent.'),
      { ago: 5450, tool: 'mcp__omac__start', input: { root: '@SHOP@', number: 125 }, result: '#125 started' },
      says(5440, 'Started. I review the PR when it is ready, then you decide.'),
      you(1620, 'Before the autumn sale: coupon codes and delivery dates.', 'acme-thread-sale'),
      says(1605, 'They do not touch the same files, so two agents can work side by side.'),
      { ago: 1600, tool: 'mcp__omac__start', input: { root: '@SHOP@', number: 128 }, result: '#128 started' },
      { ago: 1595, tool: 'mcp__omac__start', input: { root: '@SHOP@', number: 134 }, result: '#134 started' },
      says(1590, 'Both are started. Coupon codes should come first; the delivery date needs the carrier\'s holidays.'),
      you(900, '> Before the autumn sale: coupon codes and delivery dates.\n\nWill both be ready by Friday?'),
      says(850, 'Yes, with a day to spare.\n\n- **Coupon codes**: they work, the agent checks them on a small phone.\n- **Delivery date**: it shows on the page, weekends are left to test.\n\nI will bring you each PR once I have reviewed it.'),
    ],
    'acme-mobile-companion': [
      you(8000, 'The order screen is unreadable at night.', 'acme-thread-night'),
      { ago: 7900, tool: 'mcp__omac__start', input: { root: '@MOBILE@', number: 39 }, result: '#39 started' },
      says(7890, 'It ignores the dark mode. An agent is on it.'),
      you(1620, 'Two things customers ask for: a cart that survives a lost network, and signing in without a password.', 'acme-thread-mobile'),
      { ago: 1600, tool: 'mcp__omac__start', input: { root: '@MOBILE@', number: 42 }, result: '#42 started' },
      { ago: 1595, tool: 'mcp__omac__start', input: { root: '@MOBILE@', number: 45 }, result: '#45 started' },
      says(1590, 'Both are started. The cart begins with a plan, for you to approve.'),
    ],
    'acme-docs-companion': [
      you(9100, 'Fix the broken links in the guides.', 'acme-thread-docs'),
      { ago: 9080, tool: 'mcp__omac__start', input: { root: '@DOCS@', number: 19 }, result: '#19 started' },
      says(5400, 'Done and merged: seven links in four guides.'),
    ],
  },

  asks: {
    'acme-mobile-45': { question: 'Where should the passkey be offered first?', choices: ['After the next sign-in', 'After an order', 'Only in the settings'] },
    // The words of Claude Code's own menu, which the plan card knows (packages/agents/lib/stream.ts).
    'acme-mobile-42': { question: 'Approve this plan?', choices: ['Yes, and use auto mode', 'Yes, and allow all edits this session', 'Yes, and approve each edit', 'No, keep planning'] },
  },

  reports: {
    'acme-shop-128': { ago: 430, summary: 'Coupon codes work at checkout; a last check on a small phone is under way.', files: ['checkout-coupon.png', 'checkout-expired.png'] },
    'acme-shop-125': { ago: 1340, summary: 'The product list loads its images as the customer scrolls: 310 KB instead of 4.2 MB.', files: [] },
    'acme-docs-19': { ago: 5475, summary: 'Seven broken links fixed in four guides; the link check runs on every PR.', files: [] },
  },

  merge: {
    ago: 1210,
    agent: 'acme-shop-125',
    companion: 'acme-shop-companion',
    why: 'Reviewed and tested',
    fields: {
      label: 'Acme Shop',
      recommend: 'merge',
      verdict: 'Ready to merge: the product list opens 13 times lighter, and nothing moves while scrolling.',
      changes: JSON.stringify(['The first row of products shows at once, the others as you scroll', 'Each image keeps its place, so the page no longer jumps']),
      risk: 'A customer who scrolls very fast sees a grey placeholder for an instant.',
      review: 'I read the change and opened the list on a slow phone. The first row is there in under a second. Images below it wait for the scroll, and search engines still find all of them.',
      tests: JSON.stringify([
        { name: 'Product list', ok: true, detail: '24 passed' },
        { name: 'Images', ok: true, detail: '12 passed' },
        { name: 'Whole suite', ok: true, detail: '86 passed' },
      ]),
      captures: JSON.stringify(['https://github.com/example/acme-shop/pull/141/product-list-wide.png', 'https://github.com/example/acme-shop/pull/141/product-list-phone.png']),
      after: 'none',
    },
  },

  decided: {
    ago: 7300,
    why: 'Free repairs, said on every product page',
    fields: { pr: '138', pr_url: 'https://github.com/example/acme-shop/pull/138', title: 'Say that repairs are free', head: '5f0c1d7e9a3b4c6d8e2f1a0b9c8d7e6f5a4b3c2d', recommend: 'merge', verdict: 'Ready to merge: every product page says that repairs are free.', changes: JSON.stringify(['Free repairs are said under the price']), risk: 'None found.', review: 'Read and tested.', tests: JSON.stringify([{ name: 'Whole suite', ok: true, detail: '80 passed' }]), after: 'none' },
    result: 'Merged PR #138',
  },

  artifact: {
    ago: 1500,
    name: 'Autumn sale checklist.md',
    content: '# Autumn sale checklist\n\n- [ ] Coupon codes at checkout\n- [ ] Delivery date on the product page\n- [x] Free repairs on every product page\n',
  },

  threads: { companion: 'acme-shop-companion', ids: ['acme-thread-sale', 'acme-thread-images', 'acme-thread-cache'] },

  browser: {
    agent: 'acme-shop-134',
    shot: 'product.jpg',
    url: 'http://localhost:5173/products/trail-backpack',
    title: 'Trail backpack · Acme Shop',
    cursor: { x: 640, y: 504 },
    history: [
      { ago: 40, kind: 'open', name: 'localhost:5173/products/trail-backpack' },
      { ago: 27, kind: 'select', name: 'Forest green' },
      { ago: 12, kind: 'click', name: 'Add to cart' },
    ],
  },
};
