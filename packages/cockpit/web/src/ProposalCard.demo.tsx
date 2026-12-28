import { useState } from 'react';
import { ProposalCard, type AgentProposal, type AgentProposals, type ProposalSource } from './ProposalCard.tsx';
import type { Demo } from './ds/demos.ts';

const base = { root: '/demo', path: '', source: '', proposed: null, result: '', by: '', created: 1795400000, answered: null, ranAt: null };
const KINDS: AgentProposals['kinds'] = {
  external: { title: 'write outside omac', key: 'proposal.kind.external', fields: { action: { label: 'action', key: 'proposal.field.external.action', required: true }, target: { label: 'where', key: 'proposal.field.external.target', required: true }, content: { label: 'content', key: 'proposal.field.external.content', editable: true, multiline: true } } },
  cockpit: { title: 'cockpit API call', fields: { route: { label: 'POST', required: true }, body: { label: 'body', editable: true, multiline: true } } },
  manual: { title: 'action for the user', key: 'proposal.kind.manual', fields: { action: { label: 'action', key: 'proposal.field.manual.action', required: true }, where: { label: 'where', key: 'proposal.field.manual.where', required: true }, steps: { label: 'steps', key: 'proposal.field.manual.steps', multiline: true } } },
  event: { title: 'calendar event', key: 'proposal.kind.event', fields: Object.fromEntries(['action', 'event', 'title', 'start', 'end', 'location', 'attendees', 'description', 'response', 'conflict']
    .map((name) => [name, { label: name, key: `proposal.field.event.${name}`, editable: !['action', 'event', 'conflict'].includes(name), multiline: name === 'description' }])) },
  ticket: { title: 'ticket', fields: { project: { label: 'Project', required: true }, title: { label: 'Title', editable: true, required: true }, notes: { label: 'Notes', editable: true, multiline: true } } },
};
const START: AgentProposal[] = [
  { ...base, id: 6, kind: 'external', fields: { action: 'mcp__claude_ai_Asana__asana_create_task', target: 'Website', content: '{"name":"Fix the checkout total on mobile","projects":["Website"],"due_on":"2026-12-03"}' }, why: 'The client reported it this morning; it blocks their orders.', group: 'a@1', state: 'pending', say: { key: 'proposal.say.asana_task', params: { project: 'Website', title: 'Fix the checkout total on mobile', where: 'Website' } } },
  { ...base, id: 7, kind: 'manual', fields: { action: 'Sign in to the old hosting account', where: 'the hosting console', steps: '1. Open https://example.com/console with the agency login\n2. Sign in once, so the account is not disabled\n3. Check the billing page shows no warning' }, why: 'The host disables accounts left unused 90 days; this one is at 88.', group: 'm@1', state: 'pending', question: 'Keep the account after the migration, or let it close?', say: { key: 'proposal.say.manual', params: { action: 'Sign in to the old hosting account', where: 'the hosting console' } } },
  { ...base, id: 8, kind: 'manual', fields: { action: 'Add Ann to the team', where: 'the hosting dashboard' }, why: 'She deploys the site from next week.', group: 'm@2', state: 'done', result: 'done by the user', by: 'you', answered: 1795400400, say: { key: 'proposal.say.manual', params: { action: 'Add Ann to the team', where: 'the hosting dashboard' } } },
  { ...base, id: 9, kind: 'manual', fields: { action: 'Check the GA4 server tag fires on purchase', where: 'the Addingwell container', steps: '1. Open the container\n2. Run a test order\n3. Check the purchase event in the live view' }, why: 'The conversions dropped by half since Monday.', group: 'm@3', state: 'accepted', by: 'you', answered: 1795400500, handed: 'agent', say: { key: 'proposal.say.manual', params: { action: 'Check the GA4 server tag fires on purchase', where: 'the Addingwell container' } } },
  { ...base, id: 10, kind: 'manual', fields: { action: 'Renew the domain for a year', where: 'the registrar' }, why: 'It expires on Friday.', group: 'm@4', state: 'done', by: 'agent', answered: 1795400600, ranAt: 1795400900, handed: 'agent_done', result: 'Renewed until 2027-12-19 with the agency card; the invoice is in the registrar account.', say: { key: 'proposal.say.manual', params: { action: 'Renew the domain for a year', where: 'the registrar' } } },
  { ...base, id: 11, kind: 'manual', fields: { action: 'Add the new pixel to the ad account', where: 'Meta Business Suite', steps: '1. Open the events manager\n2. Link the pixel to the ad account' }, why: 'The campaign starts tomorrow without tracking.', group: 'm@5', state: 'pending', by: 'agent', ranAt: 1795400900, handed: 'returned', result: 'Meta asks for a 2FA code sent to your phone: I cannot sign in for you.', say: { key: 'proposal.say.manual', params: { action: 'Add the new pixel to the ad account', where: 'Meta Business Suite' } } },
  { ...base, id: 1, kind: 'ticket', fields: { project: 'Website', title: 'Fix the checkout total on mobile', notes: 'The total misses the shipping cost under 400 px.' }, why: 'The client reported it this morning; it blocks their orders.', source: 'From: client\n> On my phone the total at checkout is wrong.', group: 'w@1', state: 'pending' },
  { ...base, id: 2, kind: 'ticket', fields: { project: 'Website', title: 'Reply to the client about the fix' }, why: 'Tell them when the fix ships.', group: 'w@1', state: 'pending' },
  { ...base, id: 3, kind: 'cockpit', fields: { route: '/api/routines', body: '{"root":"/demo","name":"Morning digest","cron":"0 7 * * 1-5"}' }, proposed: { route: '/api/routines', body: '{"root":"/demo","name":"Morning digest","cron":"0 8 * * 1-5"}' }, why: 'Create the morning digest routine.', group: 'c@1', state: 'done', result: '200\n{"ok":true,"id":4}', by: 'ann@example.com', answered: 1795400100 },
  { ...base, id: 4, kind: 'cockpit', fields: { route: '/api/update', body: '' }, why: 'Update and restart omac.', group: 'c@2', state: 'refused', by: 'user', answered: 1795400200 },
  { ...base, id: 5, kind: 'ticket', fields: { project: 'Ops', title: 'Renew the certificate' }, why: 'It expires in 3 days.', group: 'w@3', state: 'failed', result: 'the tracker answered 503', by: 'user', answered: 1795400300 },
];
const EVENTS: AgentProposal[] = [
  { ...base, id: 21, kind: 'event', group: 'e@1', state: 'pending', why: 'Camille proposes Thursday afternoon to go over the quote; the weekly Shop call is at 14:30.',
    fields: { action: 'create', title: 'Revised quote review — Atelier', start: '2026-12-10T14:00:00+01:00', end: '2026-12-10T15:30:00+01:00', location: 'Google Meet', attendees: 'camille.martin@atelier.example, leo@agency.example', description: 'Go over the two-week acceptance and the blog leaving batch 1.', conflict: 'Weekly Shop call 14:30–15:00' },
    say: { key: 'proposal.say.event_create', params: { title: 'Revised quote review — Atelier', when: '2026-12-10 14:00' } } },
  { ...base, id: 22, kind: 'event', group: 'e@2', state: 'pending', why: 'Inès invites you to the kick-off; your morning is free.',
    fields: { action: 'respond', event: 'https://calendar.google.com/calendar/event?eid=YXRlbGllcg', title: 'Atelier — kick-off committee', start: '2026-12-11T09:30:00+01:00', end: '2026-12-11T10:30:00+01:00', location: '12 rue des Arts, Lyon', attendees: 'ines@atelier.example, camille.martin@atelier.example', response: 'accepted' },
    say: { key: 'proposal.say.event_respond', params: { title: 'Atelier — kick-off committee', when: '' } } },
  { ...base, id: 23, kind: 'event', group: 'e@3', state: 'done', by: 'you', answered: 1795400400, result: 'event moved, guests notified https://calendar.google.com/calendar/event?eid=cG9pbnQ', why: 'Camille asks to move the monthly call by an hour.',
    fields: { action: 'update', event: 'https://calendar.google.com/calendar/event?eid=cG9pbnQ', title: 'Monthly call with Atelier', start: '2026-12-09T11:00:00+01:00', end: '2026-12-09T11:45:00+01:00', attendees: 'camille.martin@atelier.example' },
    say: { key: 'proposal.say.event_update', params: { title: 'Monthly call with Atelier', when: '' } } },
  { ...base, id: 24, kind: 'event', group: 'e@4', state: 'failed', by: 'you', answered: 1795400500, result: 'The event of the link is not in the account\'s calendar: its organiser may have deleted it.', why: 'The product shoot is cancelled: the photographer is ill.',
    fields: { action: 'delete', event: 'https://calendar.google.com/calendar/event?eid=YW5udWxl', title: 'Product photo shoot', start: '2026-12-12', end: '2026-12-13' },
    say: { key: 'proposal.say.event_delete', params: { title: 'Product photo shoot', when: '' } } },
];

const UNDECIDED: AgentProposal[] = [
  { ...base, id: 12, kind: 'cockpit', fields: { route: '/api/act', body: '{"verb":"start","args":["/demo","42"]}' }, why: 'Start the task of the checkout total.', group: 'c@3', state: 'failed', undecided: true, result: 'the start of #42 left no trace: look whether its task is there before you launch it again', by: 'you', answered: 1795400300 },
  { ...base, id: 13, kind: 'external', fields: { action: 'mcp__claude_ai_Asana__asana_create_task', target: 'Website' }, why: 'The client reported it this morning; it blocks their orders.', group: 'a@2', state: 'failed', undecided: true, result: 'nothing omac can read shows whether it was done: look where it was to be done', by: 'you', answered: 1795400300 },
];

// The same start, waiting for its worker then made.
const WAITING: AgentProposal[] = [
  { ...base, id: 14, kind: 'cockpit', fields: { route: '/api/act', body: '{"verb":"start","args":["/demo","42"]}' }, why: 'Start the task of the checkout total.', group: 'c@4', state: 'done', waits: true, by: 'you', answered: 1795400400, result: '#42 waits for mac to start in code (demo): Waiting for mac: it updates omac first (1f0c2ab → 9d3e771), then 42-checkout-total starts' },
  { ...base, id: 15, kind: 'cockpit', fields: { route: '/api/act', body: '{"verb":"start","args":["/demo","42"]}' }, why: 'Start the task of the checkout total.', group: 'c@5', state: 'done', by: 'you', answered: 1795400400, result: '#42 started in code (demo): Started 42-checkout-total on mac' },
];

// A source kept in the demo's state: Accept, Edit and Refuse move the cards as the Core would.
function useDemoSource(start: AgentProposal[]): ProposalSource {
  const [proposals, setProposals] = useState(start);
  const settle = (ids: number[], decide: (one: AgentProposal) => AgentProposal) => {
    const changed = proposals.filter((one) => ids.includes(one.id)).map(decide);
    setProposals((now) => now.map((one) => changed.find((other) => other.id === one.id) ?? one));
    return Promise.resolve(changed);
  };
  return {
    useProposals: () => ({ proposals, kinds: KINDS }),
    load: async () => ({ proposals, kinds: KINDS }),
    answer: (id, decision, fields, reply) => settle([id], (one) => (decision === 'refuse'
      ? { ...one, state: 'refused', by: 'you', reply: reply?.trim() ?? '' }
      : decision === 'self' ? { ...one, state: 'done', by: 'you', result: 'done by the user' }
      : decision === 'agent' ? { ...one, state: 'accepted', by: 'you', result: '', handed: 'agent' }
      : { ...one, state: 'done', by: 'you', fields: { ...one.fields, ...fields }, proposed: fields ? one.fields : null, result: 'created', reply: reply?.trim() ?? '' })),
    acceptGroup: (group) => settle(proposals.filter((one) => one.group === group && one.state === 'pending').map((one) => one.id), (one) => ({ ...one, state: 'done', by: 'you', result: 'created' })),
  };
}

function Cards({ start }: { start: AgentProposal[] }) {
  const source = useDemoSource(start);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 600 }}>
      {start.map((one) => <ProposalCard key={one.id} id={one.id} source={source} />)}
    </div>
  );
}

export const proposalDemos: Demo[] = [
  {
    id: 'proposal', title: 'Proposal card',
    note: 'An agent proposes an action that writes outside omac (the MCP tool propose, #1469; the companion\'s POST to the cockpit\'s API is the kind cockpit): nothing runs before the user\'s answer. The card shows its why, its fields and the text it comes from; Accept runs it, Edit opens the fields its kind lets change, Refuse runs nothing; what the agent proposed in one turn is accepted at once. The agent is told the answer, a failure with its reason. An action the user does by hand (kind manual) shows its steps, with Done / Hand to the agent / I won\'t do it (#1857): handed, it is with the agent, then done by it with what it did, or handed back with its reason; a question the agent asks first heads the card, with a field whose reply goes to the agent with the answer. Below, an action for the user with a question, one done, one with the agent, one done by the agent, one handed back, two proposals of one turn waiting, one changed then done, one refused, one failed.',
    render: () => <Cards start={START} />,
  },
  {
    id: 'proposal-event', title: 'Calendar event card',
    note: 'A Google Calendar event an agent proposes (#1678), run by omac on the Google Calendar connector once accepted, as a mail draft: the logo, the day and hours large, the duration, the place and the guests, a conflict the agent saw in the calendar, and that Google tells the guests. Below, an event to create with guests and a conflict (its fields written in place), an invitation to answer (Accept, Maybe, Decline), a move done with its link, a deletion that failed with its reason and Retry / Dismiss.',
    render: () => <Cards start={EVENTS} />,
  },
  {
    id: 'proposal-undecided', title: 'A card omac cannot tell the end of',
    note: 'omac stopped during the run of an accepted card, and nothing shows whether it was done (#1988): the card comes back to the user with why, on the warning tint, whatever its kind. It never runs again by itself: Retry runs it, Dismiss puts it aside.',
    render: () => <Cards start={UNDECIDED} />,
  },
  {
    id: 'proposal-waits', title: 'A card whose start waits for its worker',
    note: 'The start was given to a worker that is offline or updates omac first (#2119): the card says it waits, never that it is done, until that worker answers. Then it says started, or failed with the reason.',
    render: () => <Cards start={WAITING} />,
  },
];
