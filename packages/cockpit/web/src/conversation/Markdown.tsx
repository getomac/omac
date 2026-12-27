import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { issuePieces, type IssueScope } from './issueRefs.ts';
import { copyText } from './clipboard.ts';
import { FENCE, INLINE, dunderName, headingOf, indented, tableCells, tableStarts } from './markdownText.ts';
import { fading, wordBirth, wordPieces, type WordFade } from './streaming.ts';
import { t } from './text.ts';

const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;

function link(url: string, label: ReactNode, key: number) {
  if (!/^https?:\/\//i.test(url)) return <span key={key} className="md-link">{label}</span>;
  return (
    <a key={key} href={url} target="_blank" rel="noopener noreferrer" className="md-link">
      {label}
    </a>
  );
}

// How the host links a #N (issueRefs.ts): the project of the conversation, and how a task opens in it. mention: the host's
// pill for an @NAME it knows (#1746, a machine), null for a name it does not: the text stays.
export type IssueLinksValue = { scope: IssueScope; taskHref: (path: string) => string; openTask: (path: string) => void; mention?: (name: string) => ReactNode | null };
const MENTION = /(^|\s)@([\p{L}\p{N}_.-]*[\p{L}\p{N}_])/gu;
export const IssueLinks = createContext<IssueLinksValue | undefined>(undefined);
export const useIssueLinks = () => useContext(IssueLinks);

// A word or a link of a text being written (FADE), in a box of its own while it fades in (StreamedBubble animates it).
function faded(node: ReactNode, key: number, fade: WordFade | undefined): ReactNode {
  if (!fade) return node;
  const born = wordBirth(fade);
  if (!fading(born, fade.now)) return node;
  return (
    <span key={key} className="md-w" data-born={born}>
      {node}
    </span>
  );
}

function linkedText(text: string, links: IssueLinksValue | undefined, out: ReactNode[], fade?: WordFade) {
  if (links?.mention) {
    let last = 0;
    for (const match of text.matchAll(MENTION)) {
      const pill = links.mention(match[2]);
      if (!pill) continue;
      const at = (match.index ?? 0) + match[1].length;
      if (at > last) piecesOf(text.slice(last, at), links, out, fade);
      out.push(<span key={out.length} className="md-mention">{pill}</span>);
      last = at + match[2].length + 1;
    }
    if (last) return void (last < text.length && piecesOf(text.slice(last), links, out, fade));
  }
  piecesOf(text, links, out, fade);
}

function piecesOf(text: string, links: IssueLinksValue | undefined, out: ReactNode[], fade?: WordFade) {
  for (const piece of issuePieces(text, links?.scope)) {
    const key = out.length;
    if (typeof piece === 'string') {
      if (!fade) out.push(piece);
      else for (const word of piece.match(/^\s+$/) ? [piece] : wordPieces(piece)) out.push(word.trim() ? faded(word, out.length, fade) : word);
    } else if (piece.kind === 'github') out.push(faded(link(piece.url, `#${piece.number}`, key), key, fade));
    else
      out.push(faded(
        <a
          key={key}
          href={links!.taskHref(piece.path)}
          className="md-link"
          onClick={(event) => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            links!.openTask(piece.path);
          }}
        >
          #{piece.number}
        </a>,
        key,
        fade,
      ));
  }
}

export function inline(text: string, links?: IssueLinksValue, fade?: WordFade): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = new RegExp(INLINE.source, 'g');
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match[4] && dunderName(match[4])) continue;
    if (match.index > last) linkedText(text.slice(last, match.index), links, out, fade);
    const key = out.length;
    if (match[1]) out.push(faded(<code key={key}>{match[2]}</code>, key, fade));
    else if (match[3] || match[4]) out.push(<b key={key}>{inline(match[3] || match[4], links, fade)}</b>);
    else if (match[5]) out.push(<s key={key}>{inline(match[5], links, fade)}</s>);
    else if (match[6]) out.push(<i key={key}>{inline(match[6], links, fade)}</i>);
    else if (match[7]) {
      const before = out[out.length - 1];
      if (match.index > last && text[match.index - 1] === '!' && typeof before === 'string') out[out.length - 1] = before.slice(0, -1);
      out.push(link(match[8], inline(match[7], undefined, fade), key));
    } else out.push(faded(link(match[9] || match[10], match[9] || match[10], key), key, fade));
    last = pattern.lastIndex;
    if (match[0].length === 0) pattern.lastIndex++;
  }
  if (last < text.length) linkedText(text.slice(last), links, out, fade);
  return out;
}

// literal: a text you typed. Its lines keep their indentation, and a line starting with # or made
// of dashes is shown as written (a shell comment, a separator of a pasted log), not as a heading or a rule.
const startsBlock = (lines: string[], index: number, literal: boolean) => {
  const line = lines[index];
  return (
    FENCE.test(line) || (!literal && /^\s{0,3}#{1,6}\s/.test(line)) || /^\s{0,3}>/.test(line) || LIST_ITEM.test(line) || (!literal && RULE.test(line)) ||
    tableStarts(line, lines[index + 1])
  );
};

function list(lines: string[], start: number, key: number, literal: boolean, links: IssueLinksValue | undefined, fade?: WordFade): { node: ReactNode; end: number } {
  const first = lines[start].match(LIST_ITEM)!;
  const indent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: string[][] = [];
  let index = start;
  while (index < lines.length) {
    const item = lines[index].match(LIST_ITEM);
    if (item && item[1].length === indent && /\d/.test(item[2]) === ordered) {
      items.push([item[3]]);
      index++;
    } else if (lines[index].trim() && /^\s/.test(lines[index]) && lines[index].search(/\S/) > indent && items.length) {
      items[items.length - 1].push(lines[index].slice(Math.min(lines[index].search(/\S/), indent + 2)));
      index++;
    } else if (!lines[index].trim() && index + 1 < lines.length && lines[index + 1].search(/\S/) > indent && items.length) {
      items[items.length - 1].push('');
      index++;
    } else break;
  }
  const number = first[2].replace(/\D/g, '');
  const body = items.map(([head, ...rest], position) => {
    const task = head.match(/^\[( |x|X)\]\s+(.*)$/);
    const content = [task ? task[2] : head, ...rest];
    return (
      <li key={position} className={task ? 'task' : undefined}>
        {task ? <span className={`check${task[1] === ' ' ? '' : ' done'}`}>{task[1] === ' ' ? '☐' : '☑'}</span> : null}
        {rest.length ? blocks(content, literal, links, fade) : inline(content[0], links, fade)}
      </li>
    );
  });
  const node = ordered ? (
    <ol key={key} start={Number(number) !== 1 ? Number(number) : undefined}>{body}</ol>
  ) : (
    <ul key={key}>{body}</ul>
  );
  return { node, end: index };
}

function table(rows: string[], key: number, links: IssueLinksValue | undefined, fade?: WordFade) {
  const [head, ...body] = rows;
  return (
    <div key={key} className="md-table">
      <table>
        <thead>
          <tr>
            {tableCells(head).map((cell, index) => (
              <th key={index}>{inline(cell, links, fade)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, index) => (
            <tr key={index}>
              {tableCells(row).map((cell, position) => (
                <td key={position}>{inline(cell, links, fade)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const COPIED_MS = 1500;

// A fenced code block, with a button in its top right corner that copies its text (shown on hover, always on a touch
// screen), then shows a check for a moment.
function CodeBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const label = copied ? t('chat.copied') : t('chat.copy');
  return (
    <pre className="md-code">
      <code>{text}</code>
      <button
        type="button"
        className={`md-copy${copied ? ' done' : ''}`}
        title={label}
        aria-label={label}
        onClick={() => void copyText(text).then((done) => done && setCopied(true))}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {copied ? (
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          ) : (
            <>
              <rect x="8" y="8" width="12" height="12" rx="2" />
              <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
            </>
          )}
        </svg>
      </button>
    </pre>
  );
}

function blocks(lines: string[], literal = false, links?: IssueLinksValue, fade?: WordFade): ReactNode[] {
  const out: ReactNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const key = out.length;
    let match: RegExpMatchArray | null;
    let heading: ReturnType<typeof headingOf>;
    if (!line.trim()) {
      index++;
    } else if ((match = line.match(FENCE))) {
      const code: string[] = [];
      for (index++; index < lines.length && !lines[index].trim().startsWith(match[1]); index++) code.push(lines[index]);
      index++;
      out.push(<CodeBlock key={key} text={code.join('\n')} />);
    } else if (!literal && (heading = headingOf(line))) {
      out.push(
        <div key={key} className={`md-h md-h${heading.level}`}>
          {inline(heading.text, links, fade)}
        </div>,
      );
      index++;
    } else if (!literal && RULE.test(line)) {
      out.push(<hr key={key} />);
      index++;
    } else if (/^\s{0,3}>/.test(line)) {
      const quoted: string[] = [];
      for (; index < lines.length && /^\s{0,3}>/.test(lines[index]); index++) quoted.push(lines[index].replace(/^\s{0,3}>\s?/, ''));
      out.push(<blockquote key={key}>{blocks(quoted, literal, links, fade)}</blockquote>);
    } else if (tableStarts(line, lines[index + 1])) {
      const rows = [line];
      for (index += 2; index < lines.length && lines[index].includes('|') && lines[index].trim(); index++) rows.push(lines[index]);
      out.push(table(rows, key, links, fade));
    } else if (LIST_ITEM.test(line)) {
      const found = list(lines, index, key, literal, links, fade);
      out.push(found.node);
      index = found.end;
    } else {
      const paragraph: string[] = [];
      for (; index < lines.length && lines[index].trim() && !startsBlock(lines, index, literal); index++) paragraph.push(literal ? lines[index] : lines[index].trim());
      if (!paragraph.length) {
        paragraph.push(literal ? lines[index] : lines[index].trim());
        index++;
      }
      out.push(
        <p key={key}>
          {paragraph.map((text, position) => (
            <span key={position}>
              {position ? <br /> : null}
              {literal ? indented(text)[0] : null}
              {inline(literal ? indented(text)[1] : text, links, fade)}
            </span>
          ))}
        </p>,
      );
    }
  }
  return out;
}

// The blocks of TEXT without their .md box: a text drawn in parts (the one an agent streams) puts them in one box,
// spaced as Markdown spaces them, its words numbered by FADE as they are drawn.
export const markdownBlocks = (text: string, literal?: boolean, links?: IssueLinksValue, fade?: WordFade) =>
  blocks(String(text || '').replace(/\r\n?/g, '\n').split('\n'), literal, links, fade);

export function Markdown({ text, literal }: { text: string; literal?: boolean }) {
  const links = useIssueLinks();
  return <div className="md">{markdownBlocks(text, literal, links)}</div>;
}
