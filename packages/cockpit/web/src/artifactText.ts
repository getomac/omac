// The texts of an artifact (#1335) the cockpit reads: a CSV shown as a table, the result of the companion's artifact call.

// A CSV as a Markdown table: quoted fields, doubled quotes, commas or semicolons; the first line is the head.
export function csvTable(text: string): string {
  const separator = (text.split('\n')[0].match(/;/g)?.length ?? 0) > (text.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === separator) { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const kept = rows.filter((each) => each.some((value) => value.trim() !== ''));
  if (kept.length === 0) return '';
  const width = Math.max(...kept.map((each) => each.length));
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, at) => (cells[at] ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim() || ' ').join(' | ')} |`;
  return [line(kept[0]), `|${' --- |'.repeat(width)}`, ...kept.slice(1).map(line)].join('\n');
}

// The id and version an artifact call wrote, from its result (`artifact NAME vN (id ID)`, core/mcp.ts).
export function writtenOf(result: unknown): { id: number; version: number } | null {
  const match = typeof result === 'string' ? / v([0-9]+) \(id ([0-9]+)\)\s*$/.exec(result.trim()) : null;
  return match ? { id: Number(match[2]), version: Number(match[1]) } : null;
}


// The last version of each artifact written in a chat (#1642): only it draws its demo live.
export function latestVersions(written: ({ id: number; version: number } | null)[]): Map<number, number> {
  const latest = new Map<number, number>();
  for (const each of written) if (each && each.version > (latest.get(each.id) ?? 0)) latest.set(each.id, each.version);
  return latest;
}

// The version that replaced the one this call wrote, when a later one did.
export function replacedDemo(latest: Map<number, number>, tool: { result?: unknown }): number | undefined {
  const written = writtenOf(tool.result);
  const last = written ? latest.get(written.id) : undefined;
  return written && last && last > written.version ? last : undefined;
}
