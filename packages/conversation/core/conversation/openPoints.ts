// omac — the open points of a plan (#958): the last « Open points » section of its text.
// Pure, shared by the plan card (transcript.ts) and the approval rule (packages/code/core/plan.ts).

const HEADER = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?open points(?:\*\*|__)?\s*:?\s*(?:\*\*|__)?\s*(.*)$/i;
const HEADING = /^\s*#{1,6}\s/;
const NONE = /^[\s*_`.\-–—]*none[\s*_`.!]*$/i;

const bulletless = (line: string) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim();

// The open points of a plan: null without the section, [] when it says none, else one entry per point.
export function planOpenPoints(text: string): string[] | null {
  const lines = text.split('\n');
  let at = -1;
  lines.forEach((line, index) => {
    if (HEADER.test(line)) at = index;
  });
  if (at < 0) return null;
  const items: string[] = [];
  const inline = (HEADER.exec(lines[at]) as RegExpExecArray)[1].trim();
  if (inline) items.push(bulletless(inline));
  for (const line of lines.slice(at + 1)) {
    if (HEADING.test(line)) break;
    const item = bulletless(line);
    if (item) items.push(item);
  }
  if (items.length === 1 && NONE.test(items[0])) return [];
  return items.length ? items : null;
}
