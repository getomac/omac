// omac — a phone linked to this omac, live (#2096, packages/cockpit/core/phoneLink.ts): nothing is asked of Tailscale
// before she says Commencer; then the computer's state is read until its address answers, a code is shown, and the phone's
// arrival, its subscription and the notification tried are followed. The code's address stays in this page's memory:
// a reload asks for another, which revokes the one before.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, toast } from '@omac/cockpit/web/api.ts';
import { copyText } from '@omac/cockpit/web/conversation/clipboard.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { queryClient } from '@omac/cockpit/web/query.ts';
import type { Computer, PhoneLinkHandlers, PhoneLinkState, TestState } from './PhoneLink.tsx';

const EVERY_MS = 2000;
const LATE_MS = 30_000;
const COMPUTER = ['phone-link-computer'];
const PHONE = ['phone-link'];
type Linked = { device: string; label: string; arrivedAt: number | null; subscribed: boolean; testSentAt: number | null; testReceivedAt: number | null };
type Answer = { ok: boolean; output?: string; computer?: Computer; phone?: Linked | null; url?: string };

const ask = (route: string) => api<Answer>(`/api/phone-link${route}`, {}).catch((error): Answer => ({ ok: false, output: String((error as Error).message) }));

// FRESH: another phone is linked, whatever was before (the settings); else the last one linked shows as it stands (the
// first start, reopened).
export function usePhoneLink(active: boolean, fresh: boolean): PhoneLinkState & { on: Omit<PhoneLinkHandlers, 'end'>; close: () => void } {
  const [started, setStarted] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [code, setCode] = useState('');
  const [asked, setAsked] = useState(false);
  const [test, setTest] = useState<TestState>('');
  const { data: computer = null } = useQuery({
    queryKey: COMPUTER, enabled: active, refetchIntervalInBackground: true, gcTime: 0,
    queryFn: async () => (await api<Answer>('/api/phone-link/computer')).computer ?? null,
    refetchInterval: (query) => (started && query.state.data?.state !== 'ready' ? EVERY_MS : false),
  });
  const { data: linked = null } = useQuery({
    queryKey: PHONE, enabled: active && (!fresh || asked), refetchIntervalInBackground: true, gcTime: 0,
    queryFn: async () => (await api<Answer>('/api/phone-link')).phone ?? null,
    refetchInterval: (query) => ((started || query.state.data?.arrivedAt) && !query.state.data?.testReceivedAt ? EVERY_MS : false),
  });
  const phone = (!fresh || asked) && linked?.arrivedAt ? linked : null;

  // The address asked for as soon as the state allows it, once per state: a refusal waits for her Réessayer.
  const asking = useRef(false);
  const address = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    const answer = await ask('/address');
    asking.current = false;
    if (answer.computer) queryClient.setQueryData(COMPUTER, answer.computer);
    else toast(t('phone_link.failed'), true);
  }, []);
  const due = started && (computer?.state === 'address' || (computer?.state === 'consent' && !computer.page));
  useEffect(() => {
    if (due) void address();
  }, [due, address]);

  const ready = computer?.state === 'ready';
  const lost = !!code && linked === null;
  useEffect(() => {
    if (!active || !started || !ready || phone || (code && !lost)) return;
    let alive = true;
    void ask('/code').then(async (answer) => {
      if (!answer.ok || !answer.url) {
        if (alive) setStarted(false);
        return toast(t('phone_link.code_failed'), true);
      }
      await queryClient.fetchQuery({ queryKey: PHONE, queryFn: async () => (await api<Answer>('/api/phone-link')).phone ?? null }).catch(() => null);
      if (!alive) return;
      setCode(answer.url);
      setAsked(true);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, started, ready, !!phone, lost]);

  const received = !!phone?.testReceivedAt;
  useEffect(() => {
    if (received) return setTest('received');
    if (test !== 'sent') return;
    const timer = setTimeout(() => setTest('late'), LATE_MS);
    return () => clearTimeout(timer);
  }, [received, test]);

  return {
    started, computer, code, stuck, phone, test,
    close: () => void ask('/close'),
    on: {
      start: () => setStarted(true),
      stop: () => setStarted(false),
      address: () => void address(),
      copy: (text) => void copyText(text).then((copied) => toast(copied ? t('phone_link.copied') : t('share.copy_failed'), !copied)),
      stuck: setStuck,
      test: () => {
        setTest('sent');
        void ask('/test').then((answer) => {
          if (answer.ok) return;
          console.warn(`omac: the notification tried: ${answer.output}`);
          setTest('refused');
        });
      },
    },
  };
}
