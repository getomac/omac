const FENCE = /^\s*(`{3,}|~{3,})/;

// A long message folded to about `limit` characters, cut where its Markdown still reads: at the
// last blank line outside a code block, else after its last whole line (a code block left open
// is closed), else inside its first line, on a whole character.
export function folded(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const lines = text.split('\n');
  let length = 0;
  let open = '';
  let paragraph = -1;
  let kept = 0;
  for (; kept < lines.length && length + lines[kept].length <= limit; kept += 1) {
    const fence = FENCE.exec(lines[kept]);
    if (fence && !open) open = fence[1];
    else if (fence && lines[kept].trim().startsWith(open)) open = '';
    else if (!lines[kept].trim() && !open) paragraph = kept;
    length += lines[kept].length + 1;
  }
  if (paragraph > 0) return `${lines.slice(0, paragraph).join('\n').trimEnd()}\n\n…`;
  if (!kept) {
    let cut = '';
    for (const character of lines[0]) {
      if (cut.length + character.length > limit) break;
      cut += character;
    }
    return `${cut}…`;
  }
  return `${lines.slice(0, kept).join('\n')}${open ? `\n${open}` : ''}\n\n…`;
}
