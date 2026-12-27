// omac — a #N in a chat or a message links to the task of its project that carries issue N, else to the issue on
// GitHub (conversation/issueRefs.ts): the project's tasks and repository, and how a task opens, for the Markdown under it.
import { type ReactNode, useMemo } from 'react';
import { IssueLinks, type IssueLinksValue } from '@omac/cockpit/web/conversation/index.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { shown } from '@omac/cockpit/web/address.ts';
import { repoUrl } from '@omac/cockpit/web/model.ts';
import { hrefOf, placeOf } from '@omac/cockpit/web/route.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { select } from '@omac/cockpit/web/ui.ts';
import { useMachinePills } from './MachineMention.tsx';

const taskHref = (path: string) => hrefOf(placeOf({ ...shown(), task: path, item: null }));

export function useIssueLinks(root: string): IssueLinksValue | undefined {
  const repo = useSelector(domains, (state) => (root ? repoUrl(state.github, root) : ''));
  const carried = useSelector(domains, (state) =>
    root
      ? state.tasks
          .filter((task) => task.root === root && task.issue && task.issue !== '-')
          .map((task) => `${task.issue}\t${task.path}`)
          .join('\n')
      : '',
  );
  const mention = useMachinePills();
  return useMemo(() => {
    if (!root) return undefined;
    const tasks = carried ? carried.split('\n').map((line) => { const [issue, path] = line.split('\t'); return { issue, path, root }; }) : [];
    return { scope: { root, repo, tasks }, taskHref, openTask: select, mention };
  }, [root, repo, carried, mention]);
}

export function ProjectIssueLinks({ root, children }: { root: string; children: ReactNode }) {
  const links = useIssueLinks(root);
  return <IssueLinks.Provider value={links}>{children}</IssueLinks.Provider>;
}
