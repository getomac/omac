// What a plan asks you to decide (#1132): its goal in one sentence, the decisions and unknowns its own sections list, a short
// summary of each step and the meaning of each answer of Claude's plan menu; and its synthesis, read first (#1704). Pure: PlanReview.tsx draws it, from the plan's
// Markdown and the steps the Core cut (core/conversation/planSteps.ts).

export type Decision = { title: string; detail: string };
export type DecisionGroup = { heading: string; items: Decision[] };
export type StepSummary = { files: string[]; text: string };
export type PlanSynthesis = { summary: string[]; decide: { title: string; proposal: string }[]; risks: string[]; areas: string[] };
export type ChoiceMeaning = 'auto' | 'edits' | 'each' | 'keep';

const FENCE = /^\s*(?:```|~~~)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
const DECISION_HEADING =
  /^(?:\d+[.)]\s*)?(?:decisions?|décisions?|open questions?|questions? ouvertes?|unknowns?|inconnues?|risks?|risques?|hypoth[eè]ses?|assumptions?|trade-?offs?|choix|points? ouverts?|open points?)(?![\p{L}])/iu;
const GOAL_HEADING = /^(?:goals?|objectives?|aims?|but|objectifs?)(?![\p{L}])/iu;
const SUMMARY_HEADING = /^(?:summary|synth[eè]sis|synth[eè]se|tl;?\s?dr|r[ée]sum[ée])(?![\p{L}])/iu;
const APPROACH_HEADING = /^(?:approach|approche|context|contexte|overview|aper[çc]u)(?![\p{L}])/iu;
const RISK_HEADING = /^(?:\d+[.)]\s*)?(?:risks?|risques?)(?![\p{L}])/iu;
const BOLD_LEAD = /^(?:\*\*|__)(.+?)(?:\*\*|__)\s*(?:[:\-–—]\s*)?(.*)$/;
const SENTENCE = /^(.+?[.!?])\s+(?=[\p{Lu}«"`(*])/u;
const PATH = /^(?:[\w@.~-]*(?:\/[\w@.*{}~-]+)+\/?|[\w.*-]+\.(?:ts|tsx|js|mjs|cjs|sh|md|sql|css|json|py|tsv|swift|php|yml|yaml|toml|html|keys))$/;
const SUMMARY_LIMIT = 220;
const LINE_LIMIT = 160;
const SUMMARY_LINES = 5;

type Section = { level: number; heading: string; lines: string[] };

function sectionsOf(markdown: string): { intro: string[]; sections: Section[] } {
  const intro: string[] = [];
  const sections: Section[] = [];
  let fenced = false;
  for (const text of markdown.split('\n')) {
    const fence = FENCE.test(text);
    const heading = fenced || fence ? null : HEADING.exec(text);
    if (fence) fenced = !fenced;
    if (heading) sections.push({ level: heading[1].length, heading: heading[2], lines: [] });
    else (sections.length ? sections[sections.length - 1].lines : intro).push(text);
  }
  return { intro, sections };
}

/** A section's own text with its subsections, down to the next heading of its level or above. */
function withChildren(sections: Section[], at: number): string[] {
  const lines = [...sections[at].lines];
  for (let next = at + 1; next < sections.length && sections[next].level > sections[at].level; next += 1) {
    lines.push(`${'#'.repeat(sections[next].level)} ${sections[next].heading}`, ...sections[next].lines);
  }
  return lines;
}

const indentOf = (text: string) => text.length - text.trimStart().length;

function dedent(lines: string[]): string {
  const filled = lines.filter((line) => line.trim() !== '');
  const margin = filled.length ? Math.min(...filled.map(indentOf)) : 0;
  return lines.map((line) => line.slice(Math.min(margin, indentOf(line)))).join('\n').trim();
}

/** The text cut into what it lists: its top-level list items, its subsections, else its paragraphs. */
function blocksOf(lines: string[]): string[][] {
  const blocks: string[][] = [];
  let open: string[] | null = null;
  let listed = false;
  let gap = false;
  let fenced = false;
  const start = (first: string, list: boolean) => {
    open = [first];
    blocks.push(open);
    listed = list;
    gap = false;
  };
  for (const text of lines) {
    const fence = FENCE.test(text);
    if (!fenced && !fence) {
      const heading = HEADING.exec(text);
      const item = ITEM.exec(text);
      if (heading) { start(`**${heading[2]}**`, true); continue; }
      if (item && item[1].length === 0) { start(item[2], true); continue; }
      if (text.trim() === '') { gap = true; continue; }
      if (!open || (gap && !(listed && indentOf(text) > 0))) { start(text, false); continue; }
    }
    if (fence) fenced = !fenced;
    if (!open) start(text, false);
    else {
      if (gap) (open as string[]).push('');
      (open as string[]).push(text);
      gap = false;
    }
  }
  return blocks;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function decisionOf(block: string[]): Decision {
  const [first, ...rest] = block;
  const bold = BOLD_LEAD.exec(first.trim());
  if (bold) return { title: bold[1].replace(/[\s:：]+$/, ''), detail: [capital(bold[2].trim()), dedent(rest)].filter(Boolean).join('\n') };
  const sentence = SENTENCE.exec(first.trim());
  if (sentence) return { title: sentence[1], detail: [first.trim().slice(sentence[0].length), dedent(rest)].filter(Boolean).join('\n') };
  return { title: first.trim(), detail: dedent(rest) };
}

/** The sections where the plan says what it decided, what it does not know and what it risks, each item with its proposal. */
export function planDecisions(markdown: string): DecisionGroup[] {
  const { sections } = sectionsOf(markdown);
  const groups: DecisionGroup[] = [];
  let inside = 0;
  sections.forEach((section, at) => {
    if (inside && section.level > inside) return;
    inside = 0;
    if (!DECISION_HEADING.test(section.heading)) return;
    inside = section.level;
    const items = blocksOf(withChildren(sections, at)).map(decisionOf).filter((item) => item.title !== '');
    if (items.length) groups.push({ heading: section.heading.replace(/[\s:：]+$/, ''), items });
  });
  return groups;
}

/** Markdown as one line of plain text: no code blocks, list marks, headings, emphasis or link targets. */
export function plainText(markdown: string): string {
  let fenced = false;
  const kept: string[] = [];
  for (const line of markdown.split('\n')) {
    if (FENCE.test(line)) { fenced = !fenced; continue; }
    if (!fenced) kept.push(line.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/, ''));
  }
  return kept.join(' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/`+([^`]+)`+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

const cut = (text: string, limit: number) => {
  if (text.length <= limit) return text;
  const head = text.slice(0, limit - 1).replace(/\s+\S*$/, '').replace(/[\s:,;]+$/, '');
  return `${head || text.slice(0, limit - 1)}…`;
};

const firstSentence = (text: string) => SENTENCE.exec(text)?.[1] ?? text;

/** The goal of the plan in one sentence: its « Goal » section, else its title, else its first paragraph. */
export function planGoal(markdown: string): string {
  const { intro, sections } = sectionsOf(markdown);
  const goal = sections.find((section) => GOAL_HEADING.test(section.heading));
  if (goal) {
    const text = plainText(blocksOf(goal.lines)[0]?.join('\n') ?? '');
    if (text) return cut(firstSentence(text), SUMMARY_LIMIT);
  }
  const title = sections.find((section) => section.level === 1);
  if (title) return capital(plainText(title.heading).replace(/^plan\s*(?:[:—–-]\s*|\s+(?:to|for|pour)\s+)/i, ''));
  const first = blocksOf(intro.length ? intro : sections[0]?.lines ?? [])[0];
  return first ? cut(firstSentence(plainText(first.join('\n'))), SUMMARY_LIMIT) : '';
}

/** Where the steps work: the folders of the files they name, each once, in the order they come; a file at the root stays a file. */
function areasOf(steps: { title: string; body: string }[]): string[] {
  const areas: string[] = [];
  for (const step of steps) {
    for (const file of stepSummary(`${step.title}\n${step.body}`).files) {
      const path = file.replace(/\/+$/, '');
      const area = file.endsWith('/') ? path : path.slice(0, Math.max(0, path.lastIndexOf('/'))) || path;
      if (!areas.includes(area)) areas.push(area);
    }
  }
  return areas;
}

/** What the agent will do, in a few lines: its « Summary » section as it wrote it, else its goal and the first sentence of its approach or context. */
function summaryOf(markdown: string): string[] {
  const { sections } = sectionsOf(markdown);
  const written = sections.findIndex((section) => SUMMARY_HEADING.test(section.heading));
  if (written >= 0) {
    const lines = blocksOf(withChildren(sections, written)).map((block) => cut(plainText(block.join('\n')), SUMMARY_LIMIT)).filter(Boolean);
    if (lines.length) return lines.slice(0, SUMMARY_LINES);
  }
  const lines = [planGoal(markdown)];
  for (const section of sections.filter((each) => APPROACH_HEADING.test(each.heading))) {
    const text = plainText(blocksOf(section.lines)[0]?.join('\n') ?? '');
    if (text) lines.push(cut(firstSentence(text), LINE_LIMIT));
  }
  return lines.filter((line, at) => line && lines.indexOf(line) === at).slice(0, SUMMARY_LINES - 1);
}

/** The plan as you read it first (#1704): what the agent will do, what you decide (one line each, with its proposal), its risks and the folders its steps touch. */
export function planSynthesis(markdown: string, steps: { title: string; body: string }[]): PlanSynthesis {
  const groups = planDecisions(markdown);
  const risky = (heading: string) => RISK_HEADING.test(heading);
  return {
    summary: summaryOf(markdown),
    decide: groups.filter((group) => !risky(group.heading)).flatMap((group) => group.items).map((item) => ({
      title: cut(plainText(item.title), LINE_LIMIT),
      proposal: cut(firstSentence(plainText(item.detail)), LINE_LIMIT),
    })),
    risks: groups.filter((group) => risky(group.heading)).flatMap((group) => group.items).map((item) => cut(plainText(item.title), LINE_LIMIT)),
    areas: areasOf(steps),
  };
}

/** What a step touches and changes, in two or three lines: the files it names, then its text cut on a word. */
export function stepSummary(body: string): StepSummary {
  const files: string[] = [];
  for (const match of body.matchAll(/`([^`\n]+)`/g)) {
    const file = match[1].trim().replace(/:\d+(?:-\d+)?$/, '');
    if (PATH.test(file) && !files.includes(file)) files.push(file);
  }
  return { files, text: cut(plainText(body), SUMMARY_LIMIT) };
}

/** A step with its whole title: a title the Core shortened is the first line of its body, which then starts after it. */
export function wholeStep(step: { title: string; body: string }): { title: string; body: string } {
  if (!step.title.endsWith('…')) return step;
  const [first, ...rest] = step.body.split('\n');
  if (!first.startsWith(step.title.slice(0, -1))) return step;
  return { title: first.replace(/[\s:：]+$/, ''), body: rest.join('\n').trim() };
}

const MEANINGS: [RegExp, ChoiceMeaning][] = [
  [/^yes,? and (?:use|switch to) auto mode$/i, 'auto'],
  [/^yes,? (?:and allow all edits(?: this session)?|auto-accept edits)$/i, 'edits'],
  [/^yes,? (?:and approve each edit|manually approve edits)$/i, 'each'],
  [/^(?:no,? keep planning|tell claude what to change)$/i, 'keep'],
];

/** What an answer of Claude's plan menu does, for its label in plain words; null for an answer omac does not know. */
export const choiceMeaning = (label: string): ChoiceMeaning | null =>
  MEANINGS.find(([pattern]) => pattern.test(label.trim()))?.[1] ?? null;
