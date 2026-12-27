import { Component, type ReactNode } from 'react';
import { Button } from './Button.tsx';
import { t } from './i18n.ts';
import './ErrorBoundary.css';

const reload = () => window.location.reload();

// What a part of the cockpit that failed to draw shows instead of a black screen (#913): the error, and a way back.
export function ErrorNotice({ error, compact, onReload = reload }: { error: unknown; compact?: boolean; onReload?: () => void }) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className={`error-notice${compact ? ' compact' : ''}`} role="alert">
      <b>{compact ? t('error.part_title') : t('error.title')}</b>
      <p>{t('error.hint')}</p>
      {message ? <code>{message}</code> : null}
      <Button tone="primary" onClick={onReload}>
        {t('error.reload')}
      </Button>
    </div>
  );
}

type BoundaryProps = { children: ReactNode; compact?: boolean };
type BoundaryState = { error: unknown; failed: boolean };

export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null, failed: false };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error, failed: true };
  }

  render() {
    return this.state.failed ? <ErrorNotice error={this.state.error} compact={this.props.compact} /> : this.props.children;
  }
}
