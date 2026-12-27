// omac — omac's views on the cockpit (docs/BRICKS.md § 3, the cockpit's extension point, extend.tsx): its lists of the
// side navigation (the dashboard, the agents and their History, the backlog, the projects), the detail pane, the
// workflows' dialog, the backlog's search and actions, the issue composer from a message, the cards
// an address opens (a recap, a setup draft, a review, an issue), the GitHub reads that fail, the chat's contract card,
// the To-do feed's issues to start and reviews asked of you, the Settings' project pages, the jobs' notices and the design
// system's demos. Imported by the product's entry (web/src/main.tsx) before the cockpit starts.
import { BacklogActions, BacklogList } from './Backlog.tsx';
import { WrittenLine } from './Checklist.tsx';
import { MyTasksView, homeTasks } from './MyTasks.tsx';
import { ContractCard } from './Contract.tsx';
import { Detail } from './Detail.tsx';
import { DashboardView } from './DashboardPage.tsx';
import { useAgentsWaiting } from './Agents.tsx';
import { AgentsView } from './AgentsTower.tsx';
import { Filter } from './Filter.tsx';
import { PhoneSettings } from './PhoneSettings.tsx';
import { Taken, useTaken } from './takeover.tsx';
import { t } from '@omac/cockpit/web/i18n.ts';
import { ProjectIssueLinks } from './issueLinks.tsx';
import { addJobMoves, noticeJobs, offeredBy } from './jobNotices.ts';
import { CloneDetail, CreateDetail, ProjectDetail, ProjectsList } from './Projects.tsx';
import { proposalReason, useProposalBox } from './Proposals.tsx';
import { DecisionCard } from '@omac/cockpit/web/DecisionCard.tsx';
import { type TodoEntry, openTodoCard } from '@omac/cockpit/web/Todo.tsx';
import type { TodoApp } from '@omac/cockpit/web/todo.ts';
import type { Card } from './proposals.ts';
import { useSettledMoves } from './optimistic.ts';
import { useReviewEntries } from './Reviews.tsx';
import { WorkflowsDialog } from './Workflows.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { domains } from '@omac/cockpit/web/data.ts';
import { useNightNote } from './NightTests.tsx';
import './TaskProposal.tsx';
import './CompanionProposal.tsx';
import './MergeProposal.tsx';
import './EndingProposal.tsx';
import './ReminderProposal.tsx';
import { extend, registerSettingsPanel, registerSettingsTab, registerTopNotice, registerView } from '@omac/cockpit/web/extend.tsx';
import { MetiersBody } from './MetiersSettings.tsx';
import { WatchesBody } from './Watches.tsx';
import { lazyPart } from '@omac/cockpit/web/lazyPart.tsx';
import { launchProjects } from '@omac/cockpit/web/data.ts';
import { settings } from '@omac/cockpit/web/settings.ts';
import { projectHolding } from './projectGroups.ts';
import { githubFailing } from './githubFailing.ts';
import { openComposer, updateDraft } from './compose.ts';
import { openRecap } from './openRecap.ts';
import { leaveFor, selectItem } from '@omac/cockpit/web/ui.ts';

const ProjectsSettings = lazyPart(() => import('./ProjectsSettings.tsx').then((loaded) => loaded.ProjectsSettings));
const WorkspaceConnectors = lazyPart(() => import('./WorkspaceConnectors.tsx').then((loaded) => loaded.WorkspaceConnectors));

registerView('dashboard', { list: () => <DashboardView /> });
registerView('agents', { list: () => <AgentsView />, useCount: useAgentsWaiting });
registerView('mytasks', { list: () => <MyTasksView /> });
registerView('backlog', { list: () => <BacklogList /> });
registerView('project', { list: () => <ProjectsList /> });

registerSettingsTab('projects', { label: () => t('settings.tab.projects'), icon: 'folder', text: () => `${t('settings.projects.note')} ${t('project.section.connectors')}`, body: ProjectsSettings, place: { group: 'espaces', section: 'projets', order: 20 } });
registerSettingsTab('metiers', { label: () => t('settings.tab.metiers'), note: () => t('rg.metiers.note'), icon: 'agents', text: () => `${t('metiers.note')} ${t('metiers.connectors')} prompt`, body: MetiersBody, place: { group: 'espaces', section: 'metiers', order: 40 } });
registerSettingsTab('phone', { label: () => t('phone_link.settings.title'), note: () => t('phone_link.settings.note'), icon: 'phone', text: () => `${t('phone_link.settings.open')} iphone android tailscale qr`, body: PhoneSettings, place: { group: 'comptes', section: 'telephone', order: 39 } });
registerSettingsTab('watches', { label: () => t('settings.tab.watches'), icon: 'bell', text: () => t('watch.note'), body: WatchesBody });
registerSettingsPanel('newproject', () => <ProjectDetail key="new" project={null} isNew />);
registerSettingsPanel('clone', () => <CloneDetail />);
registerSettingsPanel('create', () => <CreateDetail />);

// A job seen, ended or failed moves its card (optimistic.ts) and says so once; a clean done offers the next issue.
registerTopNotice({
  first: addJobMoves,
  changed: noticeJobs,
  offer: (job) => {
    const offered = offeredBy(job);
    return offered ? { label: t('queue.start', { number: offered.number }), run: offered.start } : null;
  },
});

function githubErrors(rows: Record<string, string>[]): string {
  const failing = githubFailing(rows);
  if (!failing.length) return '';
  const lines = failing.map(({ project, error, updated }) =>
    updated > 0
      ? t('live.github_error', { project, error, age: `${Math.max(1, Math.round((Date.now() / 1000 - updated) / 60))} min` })
      : t('live.github_never', { project, error }));
  return t('live.github', { projects: lines.join('; ') });
}

// Its row's app in To do (#1758): an issue to start or untouched, a PR to merge, a task waiting on you.
const ISSUE_APPS: Record<Card['kind'], TodoApp> = { empty: 'task', stale: 'task', ready: 'merge', waiting: 'agent' };
const ISSUE_KINDS: Record<Card['kind'], () => string> = {
  empty: () => t('todo.kind.start'), stale: () => t('todo.kind.stale'), ready: () => t('todo.kind.merge'), waiting: () => t('todo.kind.waiting'),
};

// An issue worth starting or closing (#989), a card of the To-do feed (#1540): its own buttons (Start the task first), Dismiss.
const issueEntry = (card: Card, box: ReturnType<typeof useProposalBox>): TodoEntry => ({
  key: `card:${card.key}`, filter: 'proposals', source: 'omac', title: card.title, from: [card.project, card.number ? `#${card.number}` : ''].filter(Boolean).join(' · '),
  app: ISSUE_APPS[card.kind], project: card.project, kind: ISSUE_KINDS[card.kind](),
  detail: card.kind === 'ready' && card.task?.pr ? `PR #${card.task.pr}` : card.number ? `#${card.number}` : '',
  importance: 1, dueAt: null, createdAt: card.since || 0,
  render: (tools) => (
    <DecisionCard tone="pending" label={t('mail.kind.proposal')} sentence={card.title} opinion={proposalReason(card)}
      buttons={<>{box.buttons(card).filter((button) => button.key !== 'later')}<Button tone="ghost" onClick={() => box.refuse(card)}>{t('todo.dismiss')}</Button></>} footer={tools} />
  ),
});

function useIssueEntries(): TodoEntry[] {
  const box = useProposalBox();
  return box.cards.map((card) => issueEntry(card, box));
}

// The project of a task's checkout, or of a folder: the one that holds its repo, by its label; until the projects are read,
// the task's own.
function projectOfPath(path: string): string {
  const task = domains.get().tasks.find((one) => one.path === path);
  const root = task?.root ?? path;
  return projectHolding(root, settings.get().projects ?? [])?.label ?? launchProjects().find((one) => one.root === root)?.project ?? task?.project ?? '';
}

extend({
  detail: Detail,
  projectOf: projectOfPath,
  dialogs: [WorkflowsDialog],
  // The Backlog's search and actions beside its view; on a phone, the search has its row.
  viewActions: (view, wide) => (view !== 'backlog' ? null : wide ? <><Filter /><div className="view-actions"><BacklogActions /></div></> : <BacklogActions compact />),
  phoneRow: (view) => (view === 'backlog' ? <Filter /> : null),
  effects: [useSettledMoves],
  workspaceSections: [WorkspaceConnectors],
  openCard: [
    (parts) => {
      if (parts[0] !== 'recap' || parts.length !== 3) return false;
      openRecap(parts[1], parts[2]);
      return true;
    },
    (parts) => {
      if ((parts[0] !== 'review' && parts[0] !== 'issue') || parts.length !== 3) return false;
      const { reviews, backlog } = domains.get();
      const id = `${parts[1]}#${parts[2]}`;
      const row = (parts[0] === 'review' ? reviews : backlog).find((one) => `${one.root}#${one.number}` === id);
      if (!row) return false;
      // A review still asked is a card of To do; once it is in, the PR has its page alone.
      if (parts[0] === 'review' && row.requested === '1') openTodoCard(`review:${id}`);
      else {
        leaveFor(parts[0] === 'review' ? 'agents' : 'backlog');
        selectItem(parts[0], id);
      }
      return true;
    },
  ],
  linkProblems: [(state) => githubErrors(state.github as Record<string, string>[])],
  contract: (path) => <ContractCard path={path} />,
  line: (tool) => <WrittenLine tool={tool} />,
  messageBody: (root, body) => <ProjectIssueLinks root={root}>{body}</ProjectIssueLinks>,
  messageTask: (message) => {
    updateDraft(message.root, { title: message.title, body: message.body, ready: null, error: '' });
    openComposer(message.root);
  },
  todoSources: [{ useEntries: useIssueEntries }, { useEntries: useReviewEntries }],
  homeTasks,
  serverNotes: [{ key: 'night', useNote: useNightNote }],
  demos: () => import('./omacDemos.ts'),
  takeover: { useShown: useTaken, Screen: Taken },
});
