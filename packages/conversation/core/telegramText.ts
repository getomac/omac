// omac — the companion's Markdown as Telegram shows it (#1925, telegramBot.ts): read by marked's lexer, written in the
// HTML Telegram takes (parse_mode HTML: b, i, s, code, pre, a, blockquote), everything else escaped, so that no Markdown
// shows broken and no tag shows. Headings are bold lines, lists « • » lines, tables a block of fixed width. A text over
// Telegram's 4096 characters is cut between blocks of the Markdown, before it is written, so that a tag is never cut.

import { lexer, type Token, type Tokens } from 'marked';

export const TEXT_MAX = 4096;
// The Markdown of one message: written, it grows by its tags and escapes, still under TEXT_MAX most of the time.
const SOURCE_MAX = 3500;

export const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attribute = (value: string) => escapeHtml(value).replace(/"/g, '&quot;');
const LINKABLE = /^(https?:|tg:|mailto:)/i;

function inline(tokens: Token[] | undefined): string {
  return (tokens ?? []).map((token) => {
    switch (token.type) {
      case 'strong': return `<b>${inline(token.tokens)}</b>`;
      case 'em': return `<i>${inline(token.tokens)}</i>`;
      case 'del': return `<s>${inline(token.tokens)}</s>`;
      case 'codespan': return `<code>${escapeHtml(token.text)}</code>`;
      case 'br': return '\n';
      case 'link': return LINKABLE.test(token.href) ? `<a href="${attribute(token.href)}">${inline(token.tokens)}</a>` : inline(token.tokens);
      case 'image': return LINKABLE.test(token.href) ? `<a href="${attribute(token.href)}">${escapeHtml(token.text || token.href)}</a>` : escapeHtml(token.text);
      case 'text': return 'tokens' in token && token.tokens?.length ? inline(token.tokens) : escapeHtml(token.text);
      case 'escape': return escapeHtml(token.text);
      default: return escapeHtml(String(token.raw ?? ''));
    }
  }).join('');
}

const indent = (text: string, by: string) => text.split('\n').map((line, at) => (at ? `${by}${line}` : line)).join('\n');

function table(token: Tokens.Table): string {
  const rows = [token.header.map((cell) => cell.text), ...token.rows.map((row) => row.map((cell) => cell.text))];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => (row[column] ?? '').length)));
  const line = (row: string[]) => row.map((cell, column) => cell.padEnd(widths[column])).join('  ').trimEnd();
  return `<pre>${escapeHtml([line(rows[0]), widths.map((width) => '─'.repeat(width)).join('  '), ...rows.slice(1).map(line)].join('\n'))}</pre>`;
}

function blocks(tokens: Token[], quoted = false): string {
  const written: string[] = [];
  for (const token of tokens) {
    switch (token.type) {
      case 'space': case 'def': break;
      case 'heading': written.push(`<b>${inline(token.tokens)}</b>`); break;
      case 'paragraph': written.push(inline(token.tokens)); break;
      case 'text': written.push('tokens' in token && token.tokens?.length ? inline(token.tokens) : escapeHtml(token.text)); break;
      case 'code': written.push(`<pre>${token.lang ? `<code class="language-${attribute(token.lang.split(/\s/)[0])}">` : ''}${escapeHtml(token.text)}${token.lang ? '</code>' : ''}</pre>`); break;
      // Telegram takes no quote in a quote: the inner one is its text.
      case 'blockquote': written.push(quoted ? blocks(token.tokens ?? [], true) : `<blockquote>${blocks(token.tokens ?? [], true)}</blockquote>`); break;
      case 'list': {
        const list = token as Tokens.List;
        const start = typeof list.start === 'number' ? list.start : 1;
        written.push(list.items.map((item, at) => {
          const mark = item.task ? (item.checked ? '☑' : '☐') : list.ordered ? `${start + at}.` : '•';
          const body = blocks(item.tokens.filter((one) => one.type !== 'checkbox'), quoted).replace(/\n\n/g, '\n');
          return `${mark} ${indent(body, '   ')}`;
        }).join('\n'));
        break;
      }
      case 'table': written.push(table(token as Tokens.Table)); break;
      case 'hr': written.push('──────────'); break;
      default: written.push(escapeHtml(String(token.raw ?? '').trim()));
    }
  }
  return written.filter((text) => text.trim()).join('\n\n');
}

// MARKDOWN as Telegram's HTML.
export const telegramHtml = (markdown: string): string => blocks(lexer(markdown)).trim();

// A code block too long for one message: cut between its lines, each piece fenced again.
function codePieces(token: Tokens.Code): string[] {
  const pieces: string[] = [];
  let piece: string[] = [];
  const flush = () => {
    if (piece.length) pieces.push(`\`\`\`${token.lang ?? ''}\n${piece.join('\n')}\n\`\`\`\n\n`);
    piece = [];
  };
  for (const line of token.text.split('\n')) {
    if (piece.join('\n').length + line.length > SOURCE_MAX - 40) flush();
    piece.push(line);
  }
  flush();
  return pieces;
}

// MARKDOWN written, cut again between its lines while it is too long; a single line too long, its text cut plain.
function fit(markdown: string, max: number): string[] {
  const html = telegramHtml(markdown);
  if (html.length <= max) return html ? [html] : [];
  const lines = markdown.split('\n');
  if (lines.length > 1) {
    const half = Math.ceil(lines.length / 2);
    return [...fit(lines.slice(0, half).join('\n'), max), ...fit(lines.slice(half).join('\n'), max)];
  }
  const pieces: string[] = [];
  const step = Math.floor(max / 5);
  for (let at = 0; at < markdown.length; at += step) pieces.push(escapeHtml(markdown.slice(at, at + step)));
  return pieces;
}

// MARKDOWN as the messages Telegram takes, in order: each MAX characters at most, every tag closed in it.
export function telegramMessages(markdown: string, max = TEXT_MAX): string[] {
  const messages: string[] = [];
  let chunk = '';
  const flush = () => {
    if (chunk.trim()) messages.push(...fit(chunk, max));
    chunk = '';
  };
  for (const token of lexer(markdown)) {
    const raws = token.type === 'code' && token.raw.length > SOURCE_MAX ? codePieces(token as Tokens.Code) : [token.raw];
    for (const raw of raws) {
      if (chunk && chunk.length + raw.length > SOURCE_MAX) flush();
      chunk += raw;
    }
  }
  flush();
  return messages;
}

// HTML Telegram refused (« can't parse entities »), as plain text.
export const plainOf = (html: string): string => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
