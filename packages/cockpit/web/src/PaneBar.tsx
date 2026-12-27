import type { ReactNode } from 'react';
import { t } from './i18n.ts';
import { Button } from './Button.tsx';

const BackToChat = ({ back }: { back: () => void }) => (
  <Button tone="ghost" onClick={back}>
    {t('proof.back_to_chat')}
  </Button>
);

// The bar every view of a task opens under: back to the conversation, the view's name, the task, then the view's own actions.
export function PaneBar({ back, title, line, children }: { back: () => void; title: string; line?: string; children?: ReactNode }) {
  return (
    <div className="subbar">
      <BackToChat back={back} />
      <b>{title}</b>
      <span className="line">{line}</span>
      {children ? <div className="subbar-actions">{children}</div> : null}
    </div>
  );
}
