// omac — the steps of a plan (#1057): the Markdown of an ExitPlanMode cut into short titled steps, without a model.
// A plan that lists its steps (a numbered list, or sections) gives an outline: the text before the steps, the steps, the text
// after. Pure, so the plan card, the review of the plan and the trail read it the same way. A plan with no such structure
// gives null and stays text.

export type PlanStep = { title: string; body: string };
export type PlanOutline = { style: 'list' | 'sections'; level: number; before: string; steps: PlanStep[]; after: string };

export const TITLE_LIMIT = 60;

const FENCE = /^\s*(?:```|~~~)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*$/;
const ITEM = /^\d+[.)]\s+(.*)$/;
const STEP_HEADING = /^(?:étapes?|etapes?|steps?|plan d'action|plan of action|plan|implementation(?: steps)?|implémentation|approach|approche|changes|work|tasks?|tâches?)\b/i;
const OTHER_HEADING = /^(?:contexte|context|background|vérifications?|verifications?|tests?|checks?|open points|risks?|risques?|notes?|summary|résumé|unknowns?|inconnues?)\b/i;
const NUMBERING = /^(?:(?:étape|etape|step)\s*\d+\s*[:.)\-–—]?\s*|\d+[.)]\s+)/i;

/** The text cut on a word, with an ellipsis when it was longer than the limit. */
export function shortenAt(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit - 1).replace(/\s+\S*$/, '').replace(/[\s:,;]+$/, '');
  return `${cut || text.slice(0, limit - 1)}…`;
}

type Line = { text: string; fenced: boolean; level: number; heading: string };

function lineOf(text: string, fenced: boolean): Line {
  const match = fenced ? null : HEADING.exec(text);
  return { text, fenced, level: match ? match[1].length : 0, heading: match ? match[2] : '' };
}

function readLines(markdown: string): Line[] {
  let inside = false;
  return markdown.split('\n').map((text) => {
    const fence = FENCE.test(text);
    const fenced = inside || fence;
    if (fence) inside = !inside;
    return lineOf(text, fenced);
  });
}

const indentOf = (text: string) => text.length - text.trimStart().length;
const trimBlank = (lines: string[]): string[] => {
  let from = 0;
  let to = lines.length;
  while (from < to && lines[from].trim() === '') from += 1;
  while (to > from && lines[to - 1].trim() === '') to -= 1;
  return lines.slice(from, to);
};

function dedent(lines: string[]): string {
  const filled = lines.filter((line) => line.trim() !== '');
  const margin = filled.length ? Math.min(...filled.map(indentOf)) : 0;
  return trimBlank(lines.map((line) => line.slice(Math.min(margin, indentOf(line))))).join('\n');
}

// "**Title** — rest" or a long line: the title is short, the whole line stays readable in the body.
function titled(first: string, rest: string[]): PlanStep {
  const bold = /^(?:\*\*|__)(.+?)(?:\*\*|__)\s*(?:[:\-–—]\s*)?(.*)$/.exec(first);
  const head = (bold ? bold[1] : first).replace(/[\s:：]+$/, '');
  const tail = bold ? bold[2].trim() : '';
  const title = shortenAt(head, TITLE_LIMIT);
  const lead = title === head ? tail : [head, tail].filter(Boolean).join(' ');
  return { title, body: [lead, dedent(rest)].filter(Boolean).join('\n') };
}

const joined = (lines: Line[]) => lines.map((line) => line.text).join('\n');
const before = (lines: Line[], at: number) => (at > 0 ? `${joined(lines.slice(0, at))}\n` : '');

function listOutline(lines: Line[], from: number, to: number): PlanOutline | null {
  const first = lines.findIndex((line, at) => at >= from && at < to && !line.fenced && ITEM.test(line.text));
  if (first < 0) return null;
  const steps: PlanStep[] = [];
  let end = first;
  let at = first;
  while (at < to) {
    const match = lines[at].fenced ? null : ITEM.exec(lines[at].text);
    if (!match) break;
    let next = at + 1;
    while (next < to && (lines[next].fenced || lines[next].text.trim() === '' || indentOf(lines[next].text) > 0)) next += 1;
    let last = next;
    while (last > at + 1 && lines[last - 1].text.trim() === '') last -= 1;
    steps.push(titled(match[1], lines.slice(at + 1, last).map((line) => line.text)));
    end = last;
    at = next;
  }
  return { style: 'list', level: 0, before: before(lines, first), steps, after: joined(lines.slice(end)) };
}

function sectionEnd(lines: Line[], from: number, level: number, to: number): number {
  let at = from + 1;
  while (at < to && !(lines[at].level > 0 && lines[at].level <= level)) at += 1;
  return at;
}

function sectionsOutline(lines: Line[], from: number, to: number, level: number): PlanOutline | null {
  const starts: number[] = [];
  for (let at = from; at < to; at += 1) {
    if (lines[at].level === level && !OTHER_HEADING.test(lines[at].heading)) starts.push(at);
  }
  if (starts.length < 2) return null;
  const first = starts[0];
  const last = starts[starts.length - 1];
  const end = sectionEnd(lines, last, level, to);
  for (let at = first; at < end; at += 1) {
    if (lines[at].level > 0 && lines[at].level <= level && !starts.includes(at)) return null;
  }
  const steps = starts.map((start) => {
    const stop = sectionEnd(lines, start, level, to);
    const title = lines[start].heading.replace(NUMBERING, '').replace(/[\s:：]+$/, '') || lines[start].heading;
    return { title: shortenAt(title, TITLE_LIMIT), body: dedent(lines.slice(start + 1, stop).map((line) => line.text)) };
  });
  return { style: 'sections', level, before: before(lines, first), steps, after: joined(lines.slice(end)) };
}

/** The plan cut into steps: the numbered list or the sections under its « Steps » heading, else its sections, else a numbered list; null without any. */
export function planSteps(markdown: string): PlanOutline | null {
  const lines = readLines(markdown);
  const holder = lines.findIndex((line) => line.level > 1 && STEP_HEADING.test(line.heading) && !OTHER_HEADING.test(line.heading));
  if (holder >= 0) {
    const level = lines[holder].level;
    const end = sectionEnd(lines, holder, level, lines.length);
    const listed = listOutline(lines, holder + 1, end);
    if (listed) return listed;
    for (let child = level + 1; child <= 6; child += 1) {
      const sectioned = sectionsOutline(lines, holder + 1, end, child);
      if (sectioned) return sectioned;
    }
  }
  for (const level of [2, 3]) {
    const sectioned = sectionsOutline(lines, 0, lines.length, level);
    if (sectioned) return sectioned;
  }
  return listOutline(lines, 0, lines.length);
}
