import type { Chosen, Option } from './startOptions.ts';

// The environment a start names to bring nothing up (board_issue start: the stack off, the project's default env kept).
export const NO_ENV = 'none';

// The environments a start offers: the project's, then None, once it has at least one; the project's default stays the one marked,
// None itself when start-options lists it as the default.
export const envChoices = (env: Option[]): Option[] => (!env.length ? [] : env.some((option) => option.name === NO_ENV) ? env : [...env, { name: NO_ENV, hint: '', selected: '' }]);

// The environment a home box start brings up in the background (#1145): the agent starts at once.
export const BACKGROUND_STACK = 'bg';

// The environments a project really has, None left out: its own, and the local one when it has something to bring up (docker or a front).
export const projectEnvs = (env: Option[]): Option[] => env.filter((option) => option.name !== NO_ENV && (option.name !== 'local' || !!option.hint));

// The home box's environment switch (#1145) applied to a choice, for a project that has an environment: off, None; on, the chosen
// environment (the first of the project's when that is None) brought up in the background. Nothing remembered: on unless the project's default is None.
export function withEnvSwitch(chosen: Chosen, env: Option[], remembered: boolean | undefined): Chosen {
  const own = projectEnvs(env);
  if (!own.length) return chosen;
  if (!(remembered ?? chosen.env !== NO_ENV)) return { ...chosen, env: NO_ENV };
  return { ...chosen, env: own.some((option) => option.name === chosen.env) ? chosen.env : own[0].name, stack: BACKGROUND_STACK };
}
