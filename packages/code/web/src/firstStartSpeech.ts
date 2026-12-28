// omac — what the assistant says on the left page of the guided first start (#2100): fixed words of omac's, by the step,
// the uses and where things stand, so that a step never waits for its answer.
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import type { FirstStartProps } from './FirstStartView.tsx';
import { freeOf, type TaskCard } from './FirstStartTask.tsx';
import { phoneDone } from './PhoneLink.tsx';

export type Speech = { title: string; lines: string[] };
type Said = Pick<FirstStartProps, 'step' | 'path' | 'uses' | 'name' | 'dry' | 'claudeGoogle' | 'clients' | 'triage' | 'task' | 'phone'>;

function clientsSpeech({ uses, clients }: Said): Speech {
  const projects = uses.includes('projects');
  const daily = uses.includes('daily');
  if (clients.state === 'ask' || clients.state === 'look') {
    if (projects && daily) return { title: t('first.clients.ask_both'), lines: [t('first.clients.ask_both_why')] };
    return projects ? { title: t('first.clients.ask'), lines: [] } : { title: t('first.clients.ask_daily'), lines: [t('first.clients.ask_daily_why')] };
  }
  if (clients.google === 'absent') return { title: t('first.clients.noted'), lines: [t('first.clients.without_google')] };
  if (clients.google === 'failed') return { title: t('first.clients.unread_title'), lines: [t('first.clients.unread')] };
  return clients.labels.length ? { title: t('first.clients.looked'), lines: [t('first.clients.proposed')] } : { title: t('first.clients.noted'), lines: [t('first.clients.unlabelled')] };
}

function failedSpeech(cause: string): Speech {
  if (cause === 'stopped') return { title: t('first.triage.stopped'), lines: [t('first.triage.ko_stopped')] };
  if (cause === 'absent') return { title: t('first.triage.nothing_to_read'), lines: [t('first.triage.absent')] };
  const why = cause === 'claude_refused' ? t('first.triage.ko_claude_refused') : cause === 'claude_limit' ? t('first.triage.ko_claude_limit') : cause === 'claude_silent' ? t('first.triage.ko_claude_silent')
    : cause === 'refused' ? t('first.triage.ko_refused') : cause === 'quota' ? t('first.triage.ko_quota') : t('first.triage.ko_unreachable');
  return { title: t('first.triage.unread'), lines: [why] };
}

function triageSpeech(triage: Said['triage']): Speech {
  if (!triage) return { title: t('first.triage.go'), lines: [t('first.triage.start')] };
  const { phase, cause, decisions, unprepared } = triage;
  if (phase === 'failed') return failedSpeech(cause);
  if (phase === 'held') return { title: t('first.triage.held_title'), lines: [t('first.triage.held_note')] };
  if (phase === 'empty') return { title: t('first.triage.calm'), lines: [t('first.triage.empty')] };
  if (phase !== 'done') return { title: t('first.triage.go'), lines: [t('first.triage.start')] };
  const left = unprepared ? [tn('first.triage.unprepared', unprepared)] : [];
  if (decisions) return { title: tn('first.triage.decisions', decisions), lines: [t('first.triage.decide_how'), ...left] };
  const looked = triage.tally.decide;
  if (looked && !unprepared) return { title: tn('first.triage.look', looked), lines: [t('first.triage.look_where')] };
  return unprepared ? { title: t('first.triage.none_ready'), lines: left } : { title: t('first.triage.calm'), lines: [t('first.triage.no_decision')] };
}

function writeSpeech(card: TaskCard): Speech {
  if (freeOf(card)) return { title: t('first.task.what'), lines: [t('first.task.off')] };
  if (card.draft.state === 'read') return { title: t('first.task.reread'), lines: [t('first.task.reread_how', { repo: card.repos.find((one) => one.root === card.draft.root)?.repo ?? '' })] };
  return card.picks?.left ? { title: t('first.task.none_fit'), lines: [t('first.task.none_fit_why'), t('first.task.say')] } : { title: t('first.task.empty'), lines: [t('first.task.say')] };
}

function handedSpeech({ task, agent }: TaskCard): Speech {
  if (task?.state === 'failed') return { title: t('first.task.failed_title'), lines: [t('first.task.failed_why')] };
  if (task?.state === 'unknown') return { title: t('first.task.unknown_title'), lines: [t('first.task.unknown_why')] };
  if (agent.state === 'waits') return { title: t('first.task.waits'), lines: [t('first.task.waits_where')] };
  if (agent.state === 'ready') return { title: t('first.task.ready'), lines: [t('first.task.ready_where')] };
  if (agent.state === 'gone') return { title: t('first.task.gone'), lines: [t('first.task.gone_why')] };
  return { title: t('first.task.on_it'), lines: [t('first.task.on_it_how', { repo: task?.repo ?? '' }), t('first.task.no_wait')] };
}

function taskSpeech(card: TaskCard): Speech {
  switch (card.phase) {
    case 'none': return { title: t('first.task.none'), lines: [t('first.task.none_why')] };
    case 'cloning': return { title: t('first.task.start'), lines: [t('first.task.cloning_why')] };
    case 'clones': return { title: t('first.task.clones'), lines: [t('first.task.clones_why')] };
    case 'reading': return { title: t('first.task.start'), lines: [t('first.task.reading_why')] };
    case 'unread': return { title: t('first.task.unread'), lines: [t('first.triage.ko_unreachable')] };
    case 'pick': return { title: t('first.task.start'), lines: [card.picks?.by === 'claude' ? tn('first.task.picked', card.picks.issues.length) : t('first.task.listed'), t('first.task.review')] };
    case 'write': return writeSpeech(card);
    case 'task': return handedSpeech(card);
  }
}

// Said once, on the step right after Google, when nothing is left to sort.
export function speechOf(said: Said): Speech {
  const { step, path, uses, name, dry, phone } = said;
  const code = uses.includes('code');
  const without = dry && path[path.indexOf('google') + 1] === step ? [t('first.dry')] : [];
  switch (step) {
    case 'usage': return { title: name.trim() ? t('first.use.title', { name: name.trim() }) : t('first.use.title_plain'), lines: [t('first.use.why')] };
    case 'code': return { title: t('first.code.title'), lines: [t('first.code.why'), t('first.code.yours')] };
    case 'google': return said.claudeGoogle?.screen === 'ok' ? { title: t('first.claude_google.ok'), lines: [t('first.claude_google.ok_why'), t('first.google.safe')] } : { title: code ? t('first.google.title_after') : t('first.google.title'), lines: [t('first.google.why'), t('first.google.safe')] };
    case 'tools': return { title: t('first.tools.title'), lines: [uses.join() === 'code' ? t('first.tools.why_code') : t('first.tools.why'), t('first.tools.choose'), ...without] };
    case 'clients': return clientsSpeech(said);
    case 'triage': return triageSpeech(said.triage);
    case 'task': return taskSpeech(said.task);
    default: return phoneDone(phone) ? { title: t('first.phone.ready'), lines: [t('first.phone.awake')] } : { title: t('first.phone.title'), lines: [t('first.phone.say'), t('first.phone.how'), ...without] };
  }
}
