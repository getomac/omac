// omac — a list read from elsewhere (an account, a service) read again on demand (#1690): a small button beside its
// title, with the time of the last read. What the page holds is otherwise the read made when it opened.
import { type QueryKey, useIsFetching, useQueryClient } from '@tanstack/react-query';
import { Button } from './Button.tsx';
import { Glyph } from './icons.tsx';
import { t } from './i18n.ts';
import { readAt, refreshList } from './refreshList.ts';
import './RefreshList.css';

export function RefreshListView({ at, busy, onRefresh }: { at: number; busy: boolean; onRefresh: () => void }) {
  return (
    <span className="refresh-list">
      <Button tone="ghost" className="refresh-list-button" disabled={busy} aria-busy={busy} onClick={onRefresh}>
        <Glyph name="refresh" />{busy ? t('list.refreshing') : t('list.refresh')}
      </Button>
      {at ? <small>{t('list.read_at', { time: readAt(at) })}</small> : null}
    </span>
  );
}

export function RefreshList({ queryKey }: { queryKey: QueryKey }) {
  const client = useQueryClient();
  // Rendered again when a read of it begins or ends: the time read then is the last one's.
  const busy = useIsFetching({ queryKey, exact: true }) > 0;
  return <RefreshListView at={client.getQueryState(queryKey)?.dataUpdatedAt ?? 0} busy={busy} onRefresh={() => void refreshList(client, queryKey)} />;
}
