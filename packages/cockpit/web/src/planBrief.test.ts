import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { choiceMeaning, planDecisions, planGoal, planSynthesis, stepSummary, wholeStep } from './planBrief.ts';

const lessons = readFileSync(new URL('./planBrief.sample.md', import.meta.url), 'utf8');
const csv = [
  '# Plan: export the orders as CSV', '', '## Context', 'The orders page has no export.', '', '## Steps',
  '1. **Write the CSV formatter** — a pure `toCsv(rows)` that escapes quotes.',
  '2. Add the `GET /orders.csv` route behind the same filters as the list.', '', '## Verification', '- The file opens in a spreadsheet.', '',
].join('\n');

test('the goal is the plan title, without its « Plan: »', () => {
  assert.equal(planGoal(lessons), "#1131 — Leçons partagées par les agents d'un projet");
  assert.equal(planGoal(csv), 'Export the orders as CSV');
});

test('a « Goal » section gives its first sentence, before the title', () => {
  assert.equal(planGoal('# Plan\n\n## Goal\nLet a reviewer export orders. Nothing else changes.\n'), 'Let a reviewer export orders.');
  assert.equal(planGoal('Fix the cart total. Then test it.\n\n1. Read\n2. Fix\n'), 'Fix the cart total.');
});

test('the decisions of a real plan: its unknowns and its assumptions, each with what the agent proposes', () => {
  const groups = planDecisions(lessons);
  assert.deepEqual(groups.map((group) => group.heading), ['Inconnues tranchées', 'Hypothèses à corriger']);
  const [unknowns, assumptions] = groups;
  assert.deepEqual(unknowns.items.map((item) => item.title), [
    "Format et place de l'injection pour Claude.",
    '« Relecture renvoyée puis passée ».',
    'Autopilote',
  ]);
  assert.match(unknowns.items[0].detail, /^`issue_prompt`/);
  assert.match(unknowns.items[0].detail, /\nLe rendu passe par `core_node core\/lessons.ts/);
  assert.equal(unknowns.items[2].detail, "Je retiens le défaut de l'issue. Aucune leçon ne devient active sans l'utilisateur, même en autopilote.");
  assert.equal(assumptions.items.length, 2);
  assert.match(assumptions.items[0].title, /^Les « routines proposées par défaut » ne sont pas créées toutes seules/);
  assert.match(assumptions.items[1].title, /^Il n'existe aucun motif de secret côté TS/);
});

test('a plan without such sections asks nothing', () => {
  assert.deepEqual(planDecisions(csv), []);
});

test('decision sections in English, as paragraphs or subsections, and not twice when nested', () => {
  const plan = '# Plan\n\n## Open questions\nShould the export be paged? I propose no.\n\nWhich encoding? UTF-8 with a BOM.\n\n## Risks\n### Large exports\nStream the rows.\n### Unknowns\nNone.\n\n## Steps\n1. Do it\n2. Test it\n';
  assert.deepEqual(planDecisions(plan), [
    { heading: 'Open questions', items: [{ title: 'Should the export be paged?', detail: 'I propose no.' }, { title: 'Which encoding?', detail: 'UTF-8 with a BOM.' }] },
    { heading: 'Risks', items: [{ title: 'Large exports', detail: 'Stream the rows.' }, { title: 'Unknowns', detail: 'None.' }] },
  ]);
});

test('a step summary names the files the step touches and its text, cut on a word', () => {
  const body = 'la table `lessons` (id, root, text), un index, et `ALTER TABLE` sur `core/migrations/051.sql` puis `lib/github.sh:310` et `core/inbox.ts`.\n```sql\nCREATE TABLE x;\n```';
  const summary = stepSummary(body);
  assert.deepEqual(summary.files, ['core/migrations/051.sql', 'lib/github.sh', 'core/inbox.ts']);
  assert.equal(summary.text, 'la table lessons (id, root, text), un index, et ALTER TABLE sur core/migrations/051.sql puis lib/github.sh:310 et core/inbox.ts.');
  const long = stepSummary('word '.repeat(100));
  assert.ok(long.text.length <= 220 && long.text.endsWith('…'));
  assert.deepEqual(stepSummary(''), { files: [], text: '' });
});

test('a title the Core shortened is read whole from its body', () => {
  const line = 'Add the `GET /orders.csv` route behind the same filters as the list.';
  assert.deepEqual(wholeStep({ title: 'Add the `GET /orders.csv` route behind the same…', body: `${line}\nwith tests` }), { title: line, body: 'with tests' });
  const short = { title: 'Write the CSV formatter', body: 'a pure toCsv' };
  assert.equal(wholeStep(short), short);
  const renamed = { title: 'Something else…', body: line };
  assert.equal(wholeStep(renamed), renamed);
});

test('the answers of the plan menu by their meaning, an unknown one kept as is', () => {
  assert.equal(choiceMeaning('Yes, and use auto mode '), 'auto');
  assert.equal(choiceMeaning('Yes, and allow all edits this session'), 'edits');
  assert.equal(choiceMeaning('Yes, and approve each edit'), 'each');
  assert.equal(choiceMeaning('Yes, manually approve edits'), 'each');
  assert.equal(choiceMeaning('No, keep planning'), 'keep');
  assert.equal(choiceMeaning('Tell Claude what to change'), 'keep');
  assert.equal(choiceMeaning('Yes, clear context and bypass permissions'), null);
});

test('the synthesis of a real plan without a « Summary » section: its goal, its context, its decisions in a line each, the folders it touches', () => {
  const steps = [
    { title: 'Migration', body: 'la table `lessons` dans `core/migrations/051.sql`, un index.' },
    { title: 'Core', body: 'sur le modèle de `core/inbox.ts`, seul écrivain `core/lessons.ts`.' },
    { title: 'Propositions', body: '`--lesson` dans `lib/proof.sh`, outil MCP dans `core/mcp.ts`, `lib/lessons.sh`.' },
    { title: 'Serveur', body: 'routes dans `core/server.ts` et `tests/serve_test.py`.' },
  ];
  const synthesis = planSynthesis(lessons, steps);
  assert.deepEqual(synthesis.summary, [
    "#1131 — Leçons partagées par les agents d'un projet",
    "Le besoin et le modèle de données sont fixés par l'issue.",
  ]);
  assert.deepEqual(synthesis.decide.map((item) => item.title), [
    "Format et place de l'injection pour Claude.",
    '« Relecture renvoyée puis passée ».',
    'Autopilote',
    synthesis.decide[3].title,
    synthesis.decide[4].title,
  ]);
  assert.equal(synthesis.decide[2].proposal, "Je retiens le défaut de l'issue.");
  assert.ok(synthesis.decide.every((item) => !item.proposal.includes('\n') && item.proposal.length <= 160));
  assert.deepEqual(synthesis.risks, []);
  assert.deepEqual(synthesis.areas, ['core/migrations', 'core', 'lib', 'tests']);
});

test('a « Summary » section is read as the agent wrote it, and risks are kept apart from what to decide', () => {
  const plan = [
    '# Plan: export the orders as CSV', '', '## Summary',
    '- Add an « Export » button to the orders list.', '- The file is built on the server, streamed, with the list filters.',
    '- Nothing changes for a shop that never exports.', '', '## Context', 'The orders page has no export.', '',
    '## Decisions', '- **Separator** — a comma, with a BOM. Excel reads accents.', '',
    '## Risks', '- **Large shops** — a slow query.', '- Timeouts on mobile.', '',
    '## Steps', '1. Write `src/orders/csv.ts`', '2. Route in `src/orders/routes.ts` and `server.ts`', '',
  ].join('\n');
  const synthesis = planSynthesis(plan, [{ title: 'Write', body: 'in `src/orders/csv.ts`' }, { title: 'Route', body: '`src/orders/routes.ts` and `server.ts`' }]);
  assert.deepEqual(synthesis.summary, [
    'Add an « Export » button to the orders list.',
    'The file is built on the server, streamed, with the list filters.',
    'Nothing changes for a shop that never exports.',
  ]);
  assert.deepEqual(synthesis.decide, [{ title: 'Separator', proposal: 'A comma, with a BOM.' }]);
  assert.deepEqual(synthesis.risks, ['Large shops', 'Timeouts on mobile.']);
  assert.deepEqual(synthesis.areas, ['src/orders', 'server.ts']);
});

test('a plan with an « Approach » and no summary says its goal then its approach', () => {
  const plan = '# Plan\n\n## Goal\nLet a reviewer export orders. Nothing else.\n\n## Approach\nA streamed route reuses the list query. It is tested alone.\n\n## Steps\n1. Do\n';
  assert.deepEqual(planSynthesis(plan, []).summary, ['Let a reviewer export orders.', 'A streamed route reuses the list query.']);
});
