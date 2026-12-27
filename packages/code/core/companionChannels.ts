// omac — the companion a project's messaging bots talk to (#1588 Slack, #1925 Telegram; packages/conversation/core/
// companionChannel.ts): the project's companion of the tasks (orchestrator 1), given the text as the cockpit's chat gives it
// (the board's feedback, from the user, its digest added), woken when asleep; its answer read once its turn has ended, from
// the thread that took the message when its threads run apart (#1981), else from its main conversation. A card answered in a messaging app (#1601) goes the cockpit's way: answered by the user, its agent told.

import { agentStatusOf, TRANSCRIPTS } from '@omac/conversation/chat.ts';
import { runChannel, turnAnswer, type Companion } from '@omac/conversation/companionChannel.ts';
import { runSlackBots, SlackBots } from '@omac/conversation/slackBot.ts';
import { TelegramBots } from '@omac/conversation/telegramBot.ts';
import { heldById } from '@omac/agents/held.ts';
import { answerProposal, type Answer } from '@omac/conversation/agentProposals.ts';
import { ROUTE_CONTEXT, tellProposals } from '@omac/cockpit/api.ts';
import { db, now, omac, STATE } from '@omac/base/state.ts';
import { tableRows } from '@omac/base/store.ts';
import { cockpitLink } from './passes.ts';
import { forksOf, routeChat, threadTalk } from './threadsPass.ts';
import { mainOf } from './threadView.ts';

function companionRow(root: string) {
  const companion = tableRows(db(), 'tasks').find((task) => task.orchestrator === '1' && task.root === root);
  if (!companion?.path) throw new Error(`${root} has no companion (omac orchestrator)`);
  return companion;
}

export const COMPANION_OVER_CHANNELS: Companion = {
  async send(root, text, thread) {
    const companion = companionRow(root);
    if (!companion.agent || companion.agent === '-') await omac(['orchestrator', '--wake-asleep', root]).catch(() => undefined);
    const routed = await routeChat('feedback', [companion.path, text], undefined, thread);
    if (routed) return { thread: String(routed.thread), message: String(routed.held) };
    const sent = await ROUTE_CONTEXT.act('feedback', [companion.path, text], true);
    if (sent.ok !== true) throw new Error(String(sent.output ?? 'the companion did not take it'));
    return { thread: '', message: '' };
  },
  // A message whose thread could not start went back to the main conversation (heldToMain): answered there.
  async answer(root, text, since, sent) {
    const thread = (sent.message && heldById(db(), sent.message)?.thread) ?? sent.thread;
    if (thread) {
      const { messages, status } = await threadTalk(thread);
      return turnAnswer(messages, status, text, since);
    }
    const companion = companionRow(root);
    const { messages } = await TRANSCRIPTS.read(companion.path);
    return turnAnswer(mainOf(messages, await forksOf(companion.path)), agentStatusOf(companion.agent ?? ''), text, since);
  },
};

async function answerCard(id: number, answer: Answer) {
  const proposal = await answerProposal(db(), id, { ...answer, by: 'user' }, now(), { stateDir: STATE });
  await tellProposals([proposal]);
  return proposal;
}

export function startCompanionChannels(): void {
  const options = { db: db(), stateDir: STATE, companion: COMPANION_OVER_CHANNELS, answerCard };
  runSlackBots(new SlackBots(options));
  runChannel('telegram', new TelegramBots({ ...options, cardLink: (proposal) => cockpitLink(`inbox|proposal-${proposal.id}`) }));
}
