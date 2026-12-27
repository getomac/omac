import type { Row } from '@omac/cockpit/web/types.ts';

export const canGroupIssue = (issue: Row, ids: string[]) => issue.started !== '1'
  && (!ids.length || ids[0].slice(0, ids[0].lastIndexOf('#')) === issue.root)
  && (ids.includes(`${issue.root}#${issue.number}`) || ids.length < 50);
