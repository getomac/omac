// omac — what ties a line to the rest of the cockpit (#2108, #2109): what it asks and the card that asks it, the conversation of
// who has it, whether its project has a companion. The same for a project's own page and « My tasks ».
import { useSelector } from '@omac/cockpit/web/store.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { go } from '@omac/cockpit/web/address.ts';
import { isOrchestrator } from '@omac/cockpit/web/orchestrators.ts';
import { openTodoCard, useFeedPoints } from '@omac/cockpit/web/Todo.tsx';
import { openProject } from '@omac/cockpit/web/ui.ts';
import type { ChecklistData } from './Checklist.tsx';
import type { ShownLine } from './myTasks.ts';

// NAMEOF: a project's label, by its root.
export function useLineTies(nameOf: (root: string) => string): Pick<ChecklistData, 'asked' | 'onAnswer' | 'onTalk' | 'companion'> {
  const tasks = useSelector(domains, (state) => state.tasks);
  const proposals = useSelector(domains, (state) => state.agentProposals.proposals);
  const points = useFeedPoints();
  const companionOf = (root: string) => tasks.find((task) => task.root === root && isOrchestrator(task) && task.stage !== 'cleanup');
  const questionOf = (line: ShownLine): { key: string; text: string } | null => {
    const card = /^card:([0-9]+)$/.exec(line.waits);
    if (card) return { key: `proposal:${card[1]}`, text: proposals.find((one) => one.id === Number(card[1]))?.why ?? '' };
    const path = line.session || companionOf(line.root)?.path;
    const point = path ? points.find((one) => one.path === path) : undefined;
    return point ? { key: `point:${point.id}`, text: point.text } : null;
  };
  const onTalk = (line: ShownLine) => {
    if (line.session) return tasks.some((task) => task.path === line.session) ? () => go({ task: line.session, item: null }) : null;
    if (line.thread) return () => go({ view: 'project', project: nameOf(line.root), task: '', item: null, tab: '', thread: line.thread });
    return line.hands === 'companion' && line.state === 'running' && companionOf(line.root) ? () => openProject(nameOf(line.root), '') : null;
  };
  return {
    companion: (root) => !!companionOf(root),
    asked: (line) => questionOf(line)?.text ?? '',
    onAnswer: (line) => {
      const question = questionOf(line);
      if (question) openTodoCard(question.key);
      else onTalk(line)?.();
    },
    onTalk,
  };
}
