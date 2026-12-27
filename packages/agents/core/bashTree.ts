// omac — the commands a Bash line really runs, read from its syntax tree (unbash), with a
// risk level. The Supervisor (packages/agents/lib/supervise.sh) matches its rules on what this returns; the
// glob matching stays in bash. CLI: the line on stdin, then
//   risk<TAB>level<TAB>reason        level low|medium|high
//   deny<TAB>command                 each command run, normalized and as written
//   allow<TAB>command                each command of the line's first level, as written
import { forEachChild, parse } from 'unbash';
import type { Command, ParsedScript, Redirection, SyntaxNode, Word, WordPart } from 'unbash';

export type Risk = 'low' | 'medium' | 'high';
export type Analysis = { risk: Risk; reason: string; deny: string[]; allow: string[] };

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const INTERPRETERS = /^(python[\d.]*|perl|ruby|node)$/;
const WRAPPERS = new Set(['command', 'exec', 'nohup', 'time', 'builtin']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const XARGS_VALUE_OPTIONS = new Set(['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a', '-i', '-l']);
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);
const GIT_FLAG_OPTIONS = new Set(['--no-pager', '-P', '--paginate', '-p', '--bare', '--no-replace-objects']);
const MAX_DEPTH = 5;
const RANK: Record<Risk, number> = { low: 0, medium: 1, high: 2 };

const STATIC_PARTS = new Set(['Literal', 'SingleQuoted', 'AnsiCQuoted', 'Glob']);
const isStatic = (word: Word): boolean => (word.parts ?? []).every((part) =>
  STATIC_PARTS.has(part.type) || (part.type === 'DoubleQuoted' && part.parts.every((child) => child.type === 'Literal')));
// $TMPDIR or $HOME at the head of an rm argument ("$TMPDIR"/x, ${HOME}/.cache/x), the rest literal: the Supervisor
// (supervise_rm_temp) judges the path as written, the line read once for anything that sets them.
const isHomeOrTemp = (part: WordPart): boolean => (part.type === 'SimpleExpansion' && /^\$(TMPDIR|HOME)$/.test(part.text))
  || (part.type === 'ParameterExpansion' && /^\$\{(TMPDIR|HOME)\}$/.test(part.text));
const isTempPath = (word: Word): boolean => {
  const [head, ...rest] = word.parts ?? [];
  const headOk = head && (isHomeOrTemp(head) || (head.type === 'DoubleQuoted' && head.parts.length === 1 && isHomeOrTemp(head.parts[0])));
  return Boolean(headOk) && isStatic({ ...word, parts: rest });
};
const hasCommandExpansion = (word: Word): boolean => (word.parts ?? []).some((part) =>
  part.type === 'CommandExpansion' || part.type === 'ProcessSubstitution'
  || (part.type === 'DoubleQuoted' && part.parts.some((child) => child.type === 'CommandExpansion')));

// The words of a command as the shell runs it: VAR=, env (and its options), command, exec, nohup,
// time and builtin off the front (the index where the command starts), git's global options
// dropped, rm's -r and -f, however written, as -rf.
function normalize(values: string[]): { start: number; tokens: string[] } {
  let i = 0;
  while (i < values.length) {
    const word = values[i];
    if (ASSIGNMENT.test(word) || WRAPPERS.has(word)) { i++; continue; }
    if (word === 'env') {
      i++;
      while (i < values.length && (values[i].startsWith('-') || ASSIGNMENT.test(values[i]))) i++;
      continue;
    }
    break;
  }
  const start = i;
  if (start >= values.length) return { start, tokens: [] };
  const head = values[start];
  if (head === 'git') {
    let j = start + 1;
    for (; j < values.length; j++) {
      if (GIT_VALUE_OPTIONS.has(values[j])) { j++; continue; }
      if (/^--(git-dir|work-tree|namespace)=/.test(values[j]) || GIT_FLAG_OPTIONS.has(values[j])) continue;
      break;
    }
    return { start, tokens: ['git', ...values.slice(j)] };
  }
  if (head === 'rm') {
    let recursive = false, force = false;
    const rest: string[] = [];
    for (const word of values.slice(start + 1)) {
      if (word === '--recursive') recursive = true;
      else if (word === '--force') force = true;
      else if (/^-[A-Za-z]+$/.test(word)) {
        if (/[rR]/.test(word)) recursive = true;
        if (/f/.test(word)) force = true;
        const others = word.replace(/[rRf]/g, '');
        if (others !== '-') rest.push(others);
      } else rest.push(word);
    }
    return { start, tokens: ['rm', ...(recursive && force ? ['-rf'] : recursive ? ['-r'] : force ? ['-f'] : []), ...rest] };
  }
  return { start, tokens: values.slice(start) };
}

const writesFile = (redirect: Redirection): boolean => {
  if (redirect.type !== 'Redirect' || !['>', '>>', '>|', '&>', '&>>', '<>', '>&'].includes(redirect.operator)) return false;
  const target = redirect.target?.value ?? '';
  if (redirect.operator === '>&') return !/^(\d+|-)$/.test(target);
  return target !== '/dev/null';
};

export function analyzeBash(source: string): Analysis {
  const result: Analysis = { risk: 'low', reason: '', deny: [], allow: [] };
  const raise = (risk: Risk, reason: string) => {
    if (RANK[risk] > RANK[result.risk]) { result.risk = risk; result.reason = reason; }
  };

  function runScript(script: string, depth: number, top: boolean) {
    if (depth > MAX_DEPTH) { raise('medium', 'nested-too-deep'); return; }
    const ast = parse(script);
    if (ast.errors?.length) raise('medium', 'unparsable');
    walk(ast, { script, depth, top, pipe: 0 });
  }

  type Context = { script: string; depth: number; top: boolean; pipe: number };

  function runWords(words: Word[], context: Context, written: string, node?: Command) {
    const values = words.map((word) => word.value);
    const { start, tokens } = normalize(values);
    const removes = tokens[0] === 'rm';
    if (words.some((word, index) => !isStatic(word) && !(removes && index > start && isTempPath(word)))) raise('medium', 'dynamic-word');
    if (!tokens.length) return;
    if (!isStatic(words[start])) { raise('medium', 'dynamic-command'); return; }
    result.deny.push(tokens.join(' '));
    if (written) result.deny.push(written);
    const head = tokens[0].replace(/^.*\//, '');
    const args = words.slice(start + 1);
    if (SHELLS.has(head)) return runShell(args, context, node);
    if (head === 'eval') return runEval(args, context);
    if (head === 'source' || head === '.') {
      if (args[0] && hasCommandExpansion(args[0])) raise('high', 'source-of-substitution');
      return;
    }
    if (head === 'xargs') return runXargs(args, context);
    if (head === 'find') return runFind(args, context);
    if (INTERPRETERS.test(head) && context.pipe > 0 && !args.some((arg) => !arg.value.startsWith('-'))) raise('high', 'pipe-to-interpreter');
  }

  function runShell(args: Word[], context: Context, node?: Command) {
    let i = 0;
    let code = false;
    for (; i < args.length && args[i].value.startsWith('-') && args[i].value !== '-'; i++) {
      if (/^-[A-Za-z]*c/.test(args[i].value)) code = true;
    }
    if (code) {
      const arg = args[i];
      if (!arg) return;
      if (isStatic(arg)) runScript(arg.value, context.depth + 1, false);
      else raise(hasCommandExpansion(arg) ? 'high' : 'medium', 'dynamic-shell-code');
      return;
    }
    if (args[i] && hasCommandExpansion(args[i])) raise('high', 'shell-script-from-substitution');
    if (i < args.length) return;
    const fed = node?.redirects.find((redirect) => redirect.type === 'HereDoc' || redirect.type === 'HereString');
    if (fed?.type === 'HereDoc') runScript(fed.body.text, context.depth + 1, false);
    else if (fed?.type === 'HereString' && fed.target) {
      if (isStatic(fed.target)) runScript(fed.target.value, context.depth + 1, false);
      else raise('medium', 'dynamic-shell-code');
    } else if (context.pipe > 0) raise('high', 'pipe-to-shell');
    else raise('medium', 'shell-reads-stdin');
  }

  function runEval(args: Word[], context: Context) {
    if (args.every(isStatic)) runScript(args.map((arg) => arg.value).join(' '), context.depth + 1, false);
    else raise(args.some(hasCommandExpansion) ? 'high' : 'medium', 'dynamic-eval');
  }

  function runXargs(args: Word[], context: Context) {
    let i = 0;
    for (; i < args.length && args[i].value.startsWith('-'); i++) {
      if (XARGS_VALUE_OPTIONS.has(args[i].value)) i++;
    }
    if (i < args.length) runWords(args.slice(i), { ...context, top: false }, '');
  }

  function runFind(args: Word[], context: Context) {
    for (let i = 0; i < args.length; i++) {
      if (!FIND_EXEC.has(args[i].value)) continue;
      let end = i + 1;
      while (end < args.length && args[end].value !== ';' && args[end].value !== '+') end++;
      if (end > i + 1) runWords(args.slice(i + 1, end), { ...context, top: false }, '');
      i = end;
    }
  }

  function command(node: Command, context: Context) {
    if (node.redirects.some(writesFile)) raise('medium', 'redirect');
    const written = context.top ? context.script.slice(node.pos, node.end) : '';
    if (context.top) result.allow.push(written);
    if (!node.name) {
      for (const item of node.prefix) if (item.type === 'Assignment') result.deny.push(item.text);
      return;
    }
    const args = node.args.map((arg) => (arg.type === 'Word' ? arg : { ...node.name!, value: arg.text, parts: [] }));
    const before = result.deny.length;
    runWords([node.name, ...args], context, written, node);
    const targets = node.redirects.flatMap((redirect) => (redirect.type === 'Redirect' && redirect.target ? [`${redirect.operator} ${redirect.target.value}`] : []));
    if (targets.length && result.deny.length > before) result.deny.push(`${result.deny[before]} ${targets.join(' ')}`);
  }

  function walk(node: SyntaxNode, context: Context) {
    switch (node.type) {
      case 'Script':
        if ((node as ParsedScript).errors?.length) raise('medium', 'unparsable');
        break;
      case 'Command':
        command(node, context);
        break;
      case 'CommandExpansion': case 'ProcessSubstitution': case 'ParameterExpansion':
        raise('medium', node.type === 'ParameterExpansion' ? 'parameter-expansion' : 'substitution');
        context = { ...context, top: false };
        break;
      case 'Pipeline':
        node.commands.forEach((item, index) => walk(item, { ...context, pipe: index }));
        return;
      case 'Statement': case 'AndOr':
        break;
      case 'Word': case 'Assignment': case 'Redirect': case 'HereDoc': case 'HereString': case 'HereDocBody':
        context = { ...context, top: false };
        break;
      default:
        if (context.top) raise('medium', 'compound');
        context = { ...context, top: false };
    }
    if (node.type === 'Command') {
      const tempArgs = node.name?.value === 'rm' ? node.args.filter((arg) => arg.type === 'Word' && isTempPath(arg)) : [];
      forEachChild(node, (child) => { if (!tempArgs.includes(child as Word)) walk(child, { ...context, top: false, pipe: 0 }); });
      return;
    }
    forEachChild(node, (child) => walk(child, context));
  }

  runScript(source, 0, true);
  return result;
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const analysis = analyzeBash(Buffer.concat(chunks).toString('utf8'));
  const flat = (text: string) => text.replace(/[\t\n]+/g, ' ');
  process.stdout.write([`risk\t${analysis.risk}\t${analysis.reason || '-'}`,
    ...analysis.deny.map((line) => `deny\t${flat(line)}`), ...analysis.allow.map((line) => `allow\t${flat(line)}`)].join('\n') + '\n');
}
