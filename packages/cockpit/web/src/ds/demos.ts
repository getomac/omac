import type { ReactNode } from 'react';
import { PRODUCT_DEMOS } from '../extend.tsx';
import { botAvatarDemos } from '../BotAvatar.demo.tsx';
import { changelogDemos } from '../Changelog.demo.tsx';
import { attachedFilesDemos } from '../AttachedFiles.demo.tsx';
import { imageViewerDemos } from '../ImageViewer.demo.tsx';
import { proposalDemos } from '../ProposalCard.demo.tsx';
import { decisionCardDemos } from '../DecisionCard.demo.tsx';
import { buttonDemos } from '../Button.demo.tsx';
import { healthDemos } from '../Health.demo.tsx';
import { machinesDemos } from '../Machines.demo.tsx';
import { paceBarDemos } from '../PaceBar.demo.tsx';
import { freeAnswerDemos } from '../FreeAnswer.demo.tsx';
import { chatDemos } from '../Chat.demo.tsx';
import { chatDockDemos } from '../ChatDock.demo.tsx';
import { listenDemos } from '../listen/Listen.demo.tsx';
import { toolRunDemos } from '../ToolRun.demo.tsx';
import { autopilotMarkDemos } from '../AutopilotMark.demo.tsx';
import { checkRowDemos } from '../CheckRow.demo.tsx';
import { accountConnectDemos } from '../AccountConnect.demo.tsx';
import { githubLoginDemos } from '../GithubLogin.demo.tsx';
import { routinesDemos } from '../Routines.demo.tsx';
import { appPushDemos } from '../AppPushRows.demo.tsx';
import { notifyCardsOnlyDemos } from '../NotifyCardsOnly.demo.tsx';
import { settingsRowLinkDemos } from '../SettingsRowLink.demo.tsx';
import { computerUseDemos } from '../ComputerUse.demo.tsx';
import { credentialsDemos } from '../Credentials.demo.tsx';
import { secretsDemos } from '../Secrets.demo.tsx';
import { lessonsProposalDemos } from '../LessonsProposal.demo.tsx';
import { skillProposalDemos } from '../SkillProposal.demo.tsx';
import { sourcesDemos } from '../Sources.demo.tsx';
import { serviceLogoDemos } from '../ServiceLogo.demo.tsx';
import { lessonsDemos } from '../Lessons.demo.tsx';
import { messagesDemos } from '../Messages.demo.tsx';
import { sideNavDemos } from '../SideNav.demo.tsx';
import { railDemos } from '../Rail.demo.tsx';
import { sidePanelDemos } from '../SidePanel.demo.tsx';
import { projectIconDemos } from '../ProjectIcon.demo.tsx';
import { workspacePickerDemos } from '../WorkspacePicker.demo.tsx';
import { planReviewDemos } from '../PlanReview.demo.tsx';
import { turnFilesDemos } from '../TurnFiles.demo.tsx';
import { errorBoundaryDemos } from '../ErrorBoundary.demo.tsx';
import { loaderDemos } from '../Loader.demo.tsx';
import { panelGripDemos } from '../PanelGrip.demo.tsx';
import { toastDemos } from '../Toast.demo.tsx';
import { pillDemos } from '../Pill.demo.tsx';
import { choiceListDemos } from '../ChoiceList.demo.tsx';
import { segmentedDemos } from '../Segmented.demo.tsx';
import { tabsDemos } from '../Tabs.demo.tsx';
import { skeletonDemos } from '../Skeleton.demo.tsx';
import { emptyStateDemos } from '../EmptyState.demo.tsx';
import { commandPaletteDemos } from '../CommandPalette.demo.tsx';
import { toolMatrixDemos } from '../ToolMatrix.demo.tsx';
import { agentStepsDemos } from '../AgentSteps.demo.tsx';
import { proactiveFeedDemos } from '../ProactiveFeed.demo.tsx';
import { todoDemos } from '../Todo.demo.tsx';
import { linesDemos } from '../Lines.demo.tsx';
import { colorDemos } from './colors.demo.tsx';
import { demoBlockDemos } from '../DemoBlock.demo.tsx';

// A component of the design system, drawn by its own code on sample data; its demo sits next to it (X.demo.tsx).
export type Demo = { id: string; title: string; note: string; render: () => ReactNode };

// The product's demos (extend.tsx, demos), each set in its place by its name.
const product = (name: string): Demo[] => PRODUCT_DEMOS[name] ?? [];

export const demoGroups = (): { title: string; demos: Demo[] }[] => [
  { title: 'Foundations', demos: [...colorDemos, ...buttonDemos, ...paceBarDemos, ...healthDemos, ...freeAnswerDemos, ...pillDemos, ...toastDemos, ...choiceListDemos, ...segmentedDemos, ...tabsDemos, ...linesDemos, ...checkRowDemos, ...product('pickDemos'), ...accountConnectDemos, ...githubLoginDemos, ...autopilotMarkDemos, ...loaderDemos, ...skeletonDemos, ...emptyStateDemos, ...commandPaletteDemos, ...toolMatrixDemos, ...agentStepsDemos, ...errorBoundaryDemos, ...serviceLogoDemos] },
  { title: 'Navigation and lists', demos: [...railDemos, ...sidePanelDemos, ...sideNavDemos, ...projectIconDemos, ...workspacePickerDemos, ...machinesDemos, ...product('dashboardDemos'), ...product('fleetDashboardDemos'), ...botAvatarDemos, ...product('listDemos'), ...panelGripDemos] },
  { title: 'Agents', demos: [...product('agentsDemos'), ...product('newAgentDemos')] },
  { title: 'Feed', demos: [...product('homeDemos'), ...product('myTasksDemos'), ...todoDemos, ...proactiveFeedDemos] },
  { title: 'Chat', demos: [...product('agentTrailDemos'), ...planReviewDemos, ...product('taskContextDemos'), ...product('browserDemos'), ...turnFilesDemos, ...product('diffViewDemos'), ...chatDemos, ...chatDockDemos, ...listenDemos, ...toolRunDemos, ...imageViewerDemos, ...product('artifactsDemos'), ...demoBlockDemos, ...product('decisionsDemos'), ...decisionCardDemos, ...proposalDemos, ...skillProposalDemos, ...lessonsProposalDemos, ...product('taskProposalDemos'), ...product('companionProposalDemos'), ...product('machineMentionDemos'), ...product('mergeProposalDemos'), ...product('endingCardsDemos'), ...product('reminderCardsDemos'), ...attachedFilesDemos, ...product('contractDemos'), ...product('recapDemos'), ...messagesDemos, ...product('historyDemos'), ...lessonsDemos, ...product('environmentProofDemos'), ...product('projectEnvironmentDemos'), ...product('projectSettingsDemos'), ...product('testAccountDemos'), ...product('projectHomeDemos'), ...product('checklistDemos'), ...product('firstStartDemos'), ...product('phoneLinkDemos'), ...product('metiersDemos'), ...product('projectsSettingsDemos'), ...product('taskNotesDemos'), ...product('watchesDemos'), ...product('launchedDemos'), ...product('threadsDemos'), ...product('batchListDemos'), ...product('keptLineDemos'), ...product('detailDemos')] },
  { title: 'Task views', demos: [...product('taskFlowDemos'), ...product('panelDemos')] },
  { title: 'Loop', demos: product('loopDemos') },
  { title: 'Settings', demos: [...changelogDemos, ...product('workflowsDemos'), ...routinesDemos, ...credentialsDemos, ...computerUseDemos, ...secretsDemos, ...sourcesDemos, ...appPushDemos, ...notifyCardsOnlyDemos, ...settingsRowLinkDemos] },
];
