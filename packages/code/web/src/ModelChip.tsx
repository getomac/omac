import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { api, toast } from '@omac/cockpit/web/api.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import type { Task } from '@omac/cockpit/web/types.ts';
import { menuPlace } from './taskLayout.ts';

// The model a task's agent runs on, beside its machine in the composer (#1764): its provider's mark, its name and the
// effort chosen; a click opens its menu against the chip, its left edge on the chip's, 8 px above (menuPlace). A model
// or an effort picked goes to the Core (POST /api/model), held until the agent's turn ends: its next turn runs on it,
// the task not restarted. The chip says the pick at once; the agent's transcript says the model its last turn ran on.
// Escape closes the menu first, before the layout goes back to 4/1 (TaskDetail).
// A model as people say it: claude-opus-5-6 is Opus 5.6, its date dropped; an alias (opus) keeps its word.
export function modelName(id: string): string {
  if (id.startsWith('gpt-')) return id.replace('gpt-', 'GPT-').replace(/-([a-z])/g, (_, letter: string) => ' ' + letter.toUpperCase());
  const parts = id.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '').split('-').filter(Boolean);
  if (!parts.length) return '';
  const [family, ...version] = parts;
  const word = family.charAt(0).toUpperCase() + family.slice(1);
  return version.length && version.every((part) => /^\d+$/.test(part)) ? `${word} ${version.join('.')}` : [word, ...version].join(' ');
}

export const TASK_MODELS = [
  { id: 'claude-opus-5-6', hint: () => t('model.opus_hint') },
  { id: 'claude-sonnet-5-6', hint: () => t('model.sonnet_hint') },
  { id: 'claude-haiku-5-5', hint: () => t('model.haiku_hint') },
  { id: 'claude-fable-5-2', hint: () => t('model.fable_hint') },
];
const CODEX_MODELS = [
  'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6.1-sol',
  'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-luna',
].map(id => ({ id, hint: () => 'Codex' }));

export function CodexMark({ small = false }: { small?: boolean }) {
  return (
    <span className={small ? 'prov codex sm' : 'prov codex'} title="OpenAI · Codex">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        {[0, 60, 120, 180, 240, 300].map(angle => (
          <path key={angle} transform={`rotate(${angle} 12 12)`} d="M9 13.73V7.1l5.2-3a5.8 5.8 0 0 1 8.15 7.5" />
        ))}
      </svg>
    </span>
  );
}

const EFFORTS = [
  { id: 'low', label: () => t('model.effort_low') },
  { id: 'medium', label: () => t('model.effort_medium') },
  { id: 'high', label: () => t('model.effort_high') },
];
// The family a model id names (opus, claude-opus-5-5, claude-opus-5-5[1m]): the line of the menu it ticks.
const family = (id: string) => id.startsWith('gpt-') ? id : id.replace(/^claude-/, '').split(/[-[]/)[0];

// Claude's mark, its spark in Anthropic's orange.
export function ClaudeMark({ small = false }: { small?: boolean }) {
  return (
    <span className={`prov${small ? ' sm' : ''}`} title={t('model.provider')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z" /></svg>
    </span>
  );
}

// What a task was switched to here, kept while the cockpit is open: the chip and the context's Model line say it
// before the agent's next turn shows it in its transcript.
const picked = new Map<string, { model?: string; effort?: string }>();
const pickListeners = new Set<() => void>();
export function useTaskModel(task: Task, transcriptModel: string): { model: string; effort: string } {
  const [, redraw] = useState(0);
  useEffect(() => {
    const listen = () => redraw((n) => n + 1);
    pickListeners.add(listen);
    return () => void pickListeners.delete(listen);
  }, []);
  const mine = picked.get(task.path);
  return { model: mine?.model || transcriptModel, effort: mine?.effort ?? '' };
}

async function switchTo(task: Task, pick: { model?: string; effort?: string }) {
  picked.set(task.path, { ...picked.get(task.path), ...pick });
  pickListeners.forEach((listen) => listen());
  try {
    const answer = await api<{ ok?: boolean; error?: string; output?: string }>('/api/model', { path: task.path, ...pick });
    if (answer?.ok) toast(t('model.next_turn'));
    else toast(answer?.error || answer?.output || t('model.refused'), true);
  } catch (error) {
    toast((error as Error).message || t('model.refused'), true);
  }
}

export function ModelChip({ task, model, effort, composer, codex = false }: { codex?: boolean; task: Task; model: string; effort: string; composer: RefObject<HTMLElement | null> }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ left: number; bottom: number } | null>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !chip.current || !composer.current) return;
    setPlace(menuPlace(composer.current.getBoundingClientRect(), chip.current.getBoundingClientRect()));
  }, [open, composer]);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!menu.current?.contains(event.target as Node) && !chip.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
    };
    document.addEventListener('click', close);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('click', close);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  const Mark = codex ? CodexMark : ClaudeMark;
  const name = model ? modelName(model) : t('model.default');
  const effortWord = EFFORTS.find((one) => one.id === effort);
  const pickModel = (id: string) => {
    void switchTo(task, { model: id });
    chip.current?.animate([{ transform: 'scale(.96)' }, { transform: 'none' }], 160);
    setTimeout(() => setOpen(false), 140);
  };
  return (
    <>
      <button ref={chip} type="button" className={`tk-chip model${open ? ' open' : ''}`} aria-haspopup="menu" aria-expanded={open} title={t('model.chip_title')} onClick={() => setOpen(!open)}>
        <Mark />
        <span className="tk-chip-name">{name}</span>
        {effortWord ? <small>{effortWord.label().toLowerCase()}</small> : null}
        <Glyph name="chevron" />
      </button>
      {open && composer.current ? createPortal(
        <div ref={menu} className="tk-menu" role="menu" aria-label={t('model.menu')} style={place ? { left: place.left, bottom: place.bottom } : { visibility: 'hidden' }}>
          <div className="tk-mh"><Mark />{codex ? 'OpenAI · Codex' : t('model.menu_head')}</div>
          {(codex ? CODEX_MODELS : TASK_MODELS).map((one) => (
            <button key={one.id} type="button" role="menuitemradio" aria-checked={family(model) === family(one.id)} className={`tk-mrow${family(model) === family(one.id) ? ' on' : ''}`} onClick={() => pickModel(one.id)}>
              <b>{modelName(one.id)}</b>
              <small>{one.hint()}</small>
              <span className="tk-ok"><Glyph name="check" /></span>
            </button>
          ))}
          <div className="tk-msep" />
          <div className="tk-eff">
            <span>{t('model.effort')}</span>
            <div className="seg" role="radiogroup" aria-label={t('model.effort')}>
              {EFFORTS.map((one) => (
                <button key={one.id} type="button" role="radio" aria-checked={effort === one.id} className={effort === one.id ? 'on' : ''} onClick={() => void switchTo(task, { effort: one.id })}>
                  {one.label()}
                </button>
              ))}
            </div>
          </div>
          <p className="tk-note">{t('model.note')}</p>
        </div>,
        composer.current,
      ) : null}
    </>
  );
}
