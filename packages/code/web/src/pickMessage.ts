// The message a task's agent receives from the elements pointed at on its running page (Browser tab › Point): one
// block per element, with what finds it in the code, under the page, the screen's width and what was asked.

export type Picked = {
  selector: string;
  tag: string;
  text: string;
  attributes: Record<string, string>;
  path: string;
  styles: Record<string, string>;
  rect: { x: number; y: number; width: number; height: number };
  href: string;
  viewport: { width: number; height: number; ratio: number };
};

export type Pick = { pick: Picked; request: string; shot?: string };

const quoted = (text: string) => `\`${text.replace(/`/g, "'")}\``;
const rounded = (value: number) => Math.round(value);

export function pickLines(entry: Pick, index: number): string[] {
  const { pick } = entry;
  const attributes = Object.entries(pick.attributes).map(([name, value]) => `${name}="${value}"`).join(' ');
  const styles = Object.entries(pick.styles).filter(([, value]) => value).map(([name, value]) => `${name}: ${value}`).join('; ');
  return [
    `${index + 1}. ${entry.request.trim() || '(no request)'}`,
    `   - Selector: ${quoted(pick.selector)}`,
    `   - Element: <${pick.tag}>${pick.text ? ` ${quoted(pick.text)}` : ''}, ${rounded(pick.rect.width)}×${rounded(pick.rect.height)} px at ${rounded(pick.rect.x)},${rounded(pick.rect.y)}`,
    ...(attributes ? [`   - Attributes: ${attributes}`] : []),
    `   - Path: ${pick.path}`,
    ...(styles ? [`   - Computed styles: ${styles}`] : []),
    ...(entry.shot ? [`   - Screenshot of the area: ${entry.shot}`] : []),
  ];
}

export function pickMessage(picks: Pick[], { view, width, href }: { view: 'desktop' | 'phone'; width: number; href: string }): string {
  const some = picks.filter((entry) => entry.request.trim() || entry.pick.selector);
  if (!some.length) return '';
  const many = some.length > 1;
  return [
    `On the running page ${href} (${view === 'phone' ? 'Mobile' : 'Desktop'} view, ${rounded(width)} px wide), ${many ? `${some.length} elements were pointed at` : 'an element was pointed at'}:`,
    '',
    ...some.flatMap((entry, index) => [...pickLines(entry, index), '']),
    'Find these elements in the code and apply the requests.',
  ].join('\n').trimEnd();
}
