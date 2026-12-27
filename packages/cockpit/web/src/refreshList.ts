// omac — a list read from elsewhere read again on demand (#1690, RefreshList.tsx draws its button).
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { language } from './i18n.ts';

// The query QUERY_KEY read again, whether a component shows it or not.
export const refreshList = (client: QueryClient, queryKey: QueryKey) => client.refetchQueries({ queryKey, exact: true });

// « 09:12 », the time of the last read AT (ms), '' before any.
export const readAt = (at: number) => (at ? new Date(at).toLocaleTimeString(language() || [], { hour: '2-digit', minute: '2-digit' }) : '');
