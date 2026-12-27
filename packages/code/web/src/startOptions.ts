import { envChoices } from './startEnv.ts';

// What a start offers for a project, read from `start-options`, and the choice made among it.
// OFF: an option shown but not to be chosen now (a machine offline or not up to date, #1904), WHY saying it.
export type Option = { name: string; hint: string; selected: string; from?: string; model?: string; off?: string; why?: string };
export type Options = { env: Option[]; agent: Option[]; base: Option[]; mode: Record<string, Option[]>; auto: Option[]; stack: Option[]; effort: Option[]; model: Option[]; machine: Option[]; metier: Option[]; branch: string };

export function parseOptions(output: string): Options {
  const options: Options = { env: [], agent: [], base: [], mode: {}, auto: [], stack: [], effort: [], model: [], machine: [], metier: [], branch: '' };
  for (const line of output.split('\n')) {
    const [kind, name, hint, selected, from, model] = line.split('\t');
    if (kind === 'branch') options.branch = name;
    else if (kind.startsWith('mode:')) (options.mode[kind.slice(5)] ??= []).push({ name, hint, selected });
    else if (kind === 'metier') options.metier.push({ name, hint, selected, from: from || 'omac', model: model || '' });
    else if (kind === 'env' || kind === 'agent' || kind === 'base' || kind === 'auto' || kind === 'stack' || kind === 'effort' || kind === 'model' || kind === 'machine') options[kind].push({ name, hint, selected });
  }
  return options;
}

export const preferred = (list: Option[]) => (list.find((option) => option.selected === '1' && !option.off) ?? list.find((option) => !option.off) ?? list[0])?.name ?? '';

export type Chosen = { env: string; agent: string; base: string; mode: string; auto: string; stack: string; effort: string; model: string; machine: string };

export const NOTHING_CHOSEN: Chosen = { env: '', agent: '', base: '', mode: '', auto: '', stack: '', effort: '', model: '', machine: '' };

// Each choice on its default, unless the user picked another one that the options still offer; the mode follows the agent.
export function chosenFrom(options: Options, picked: Partial<Chosen>): Chosen {
  const keep = (list: Option[], value?: string) => (value && list.some((option) => option.name === value && !option.off) ? value : preferred(list));
  const agent = keep(options.agent, picked.agent);
  return {
    env: keep(envChoices(options.env), picked.env), agent, base: keep(options.base, picked.base), mode: keep(options.mode[agent] ?? [], picked.mode),
    auto: keep(options.auto, picked.auto), stack: keep(options.stack, picked.stack),
    effort: keep(options.effort, picked.effort), model: keep(options.model, picked.model), machine: keep(options.machine, picked.machine),
  };
}
