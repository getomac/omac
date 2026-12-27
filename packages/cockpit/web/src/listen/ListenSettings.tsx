// Settings › Listen (#1889): the voice, its speed and "Test", kept by this device; the Phonon voice, installed once on the
// server with the user's Hugging Face token (the vault's HF_TOKEN, asked for only when missing or refused), and its licence.
// Each row is a pure view (Listen.demo.tsx) and its wiring.
import { useEffect, useState } from 'react';
import { Button } from '../Button.tsx';
import { language, t, tn } from '../i18n.ts';
import { api } from '../api.ts';
import { secretPrompt } from '../Secret.tsx';
import { Row, Seg, Select } from '../SettingsRows.tsx';
import { useSelector } from '../store.ts';
import { deviceVoices } from './deviceVoice.ts';
import { lastStats, listenServer, type ListenServer, type PhononStats } from './phonon.ts';
import { listenStop, listenTo, player } from './player.ts';
import { followListenServer, listenServerState } from './serverState.ts';
import { RATES, listenSettings, setListen } from './settings.ts';
import { localVoices } from './voices.ts';
import './Listen.css';

const rateText = (rate: number) => `${new Intl.NumberFormat(document.documentElement.lang || undefined).format(rate)}×`;

// What the server holds of the Phonon voice, shared by the rows (serverState.ts), asked again each second while it downloads.
function useListenServer(): [ListenServer | null, (next: ListenServer) => void] {
  const server = useSelector(listenServerState, (state) => state.server);
  useEffect(() => void followListenServer(listenServer), []);
  const setServer = (next: ListenServer) => {
    listenServerState.set({ server: next });
    if (next.state === 'downloading') void followListenServer(listenServer);
  };
  return [server, setServer];
}

// ── The voice ───────────────────────────────────────────────────────────────

export type VoiceChoice = { value: string; label: string };

export function VoiceRowView({ hint, choices, value, testing, stats, onPick, onTest }: {
  hint: string; choices: VoiceChoice[]; value: string; testing: boolean; stats: string; onPick: (value: string) => void; onTest: () => void;
}) {
  const shown = choices.find((choice) => choice.value === value)?.label ?? '';
  return (
    <Row label={t('rg.listen_voice')} hint={<>{hint}{stats ? <><br /><span className="listen-stats">{stats}</span></> : null}</>}>
      {choices.length ? <Select value={value} options={choices.map((choice) => [choice.value, choice.label])} label={t('rg.listen_voice')} shown={<span>{shown}</span>} onPick={onPick} /> : null}
      <Button type="button" disabled={!choices.length} onClick={onTest}>{testing ? t('listen.stop') : t('listen.test')}</Button>
    </Row>
  );
}

const statsText = (stats: PhononStats | null) => (stats
  ? t('listen.stats', { first: (stats.firstMs / 1000).toFixed(1), speed: (1 / stats.realTime).toFixed(1), where: stats.device === 'webgpu' ? 'WebGPU' : tn('listen.stats.threads', stats.threads) })
  : '');

export function ListenVoiceRow() {
  const [server] = useListenServer();
  const settings = useSelector(listenSettings, (state) => state);
  const testing = useSelector(player, (state) => state.current?.chat === 'settings' && state.status !== 'idle');
  const [device, setDevice] = useState<SpeechSynthesisVoice[] | null>(null);
  const [stats, setStats] = useState('');
  useEffect(() => {
    void deviceVoices().then((voices) => setDevice(localVoices(voices, language())));
  }, []);
  useEffect(() => {
    if (!testing) setStats(statsText(lastStats));
  }, [testing]);
  const phonon = server?.state === 'ready' && language() === 'fr' ? server.voices : [];
  const choices: VoiceChoice[] = [
    ...phonon.map((voice) => ({ value: `phonon:${voice.name}`, label: `${voice.name} · Phonon` })),
    ...(device ?? []).map((voice) => ({ value: `device:${voice.voiceURI}`, label: `${voice.name} · ${t('listen.this_device')}` })),
  ];
  const value = settings.engine === 'phonon' && phonon.length
    ? `phonon:${settings.voice || server?.defaultVoice || phonon[0].name}`
    : `device:${settings.deviceVoice || device?.[0]?.voiceURI || ''}`;
  const hint = device === null ? t('listen.voices.looking')
    : !choices.length ? t('listen.voices.none')
    : phonon.length ? t('listen.voices.phonon', { n: phonon.length, device: device.length })
    : tn('listen.voices.device', device.length);
  return (
    <VoiceRowView hint={hint} choices={choices} value={value} testing={testing} stats={stats}
      onPick={(picked) => {
        const [engine, ...rest] = picked.split(':');
        const name = rest.join(':');
        setListen(engine === 'phonon' ? { engine: 'phonon', voice: name } : { engine: 'device', deviceVoice: name });
      }}
      onTest={() => (testing ? listenStop() : listenTo({ key: `test-${Date.now()}`, chat: 'settings', text: t('listen.test_text'), when: '' }))} />
  );
}

// ── The speed ───────────────────────────────────────────────────────────────

export function ListenRateRow() {
  const rate = useSelector(listenSettings, (state) => state.rate);
  return (
    <Row label={t('rg.listen_rate')} hint={t('rg.listen_rate.hint')}>
      <Seg value={String(rate)} label={t('rg.listen_rate')} choices={RATES.map((one) => [String(one), rateText(one)])} onPick={(picked) => setListen({ rate: Number(picked) })} />
    </Row>
  );
}

// ── The Phonon voice, on the server ─────────────────────────────────────────

const PHONON_ERRORS: Record<NonNullable<ListenServer['error']>, () => string> = {
  token: () => t('listen.phonon.error.token'), terms: () => t('listen.phonon.error.terms'),
  network: () => t('listen.phonon.error.network'), disk: () => t('listen.phonon.error.disk'),
};

export function PhononRowView({ server, onToken, onRetry }: { server: ListenServer | null; onToken: () => void; onRetry: () => void }) {
  const percent = server?.progress?.total ? Math.round((100 * server.progress.loaded) / server.progress.total) : 0;
  const hint = !server ? t('listen.phonon.asking')
    : server.state === 'ready' ? tn('listen.phonon.ready', server.voices.length)
    : server.state === 'downloading' ? t('listen.downloading', { percent })
    : server.state === 'failed' ? PHONON_ERRORS[server.error ?? 'network']()
    : server.token ? t('listen.phonon.missing') : t('listen.phonon.no_token');
  return (
    <>
      <Row label={t('rg.listen_phonon')} hint={hint} stack={server?.state !== 'ready'}>
        {server?.state === 'downloading' ? <span className="listen-meter" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={t('rg.listen_phonon')}><i style={{ width: `${percent}%` }} /></span> : null}
        {server && server.state !== 'ready' && server.state !== 'downloading' ? (
          <>
            {server.state === 'missing' && server.token ? null : <Button type="button" tone="ghost" onClick={() => window.open(server.page, '_blank', 'noopener')}>{t('listen.phonon.terms')} ↗</Button>}
            {server.token && server.state === 'missing' ? <Button type="button" tone="primary" onClick={onRetry}>{t('listen.phonon.install')}</Button> : null}
            {server.token && server.state === 'failed' && server.error !== 'token' ? <Button type="button" onClick={onRetry}>{t('listen.phonon.retry')}</Button> : null}
            {!server.token || server.error === 'token' ? <Button type="button" tone={server.token ? undefined : 'primary'} onClick={onToken}>{server.token ? t('listen.phonon.change_token') : t('listen.phonon.add_token')}</Button> : null}
          </>
        ) : null}
      </Row>
      <p className="listen-licence">
        {t('listen.licence')}{' '}
        <a href="https://huggingface.co/gradium/phonon-40m-fr" target="_blank" rel="noreferrer">Gradium ↗</a>
      </p>
    </>
  );
}

export function ListenPhononRow() {
  const [server, setServer] = useListenServer();
  return (
    <PhononRowView server={server}
      onRetry={() => void api<ListenServer>('/api/listen/install', {}).then(setServer)}
      onToken={() => void secretPrompt({
        title: t('listen.phonon.token_title'),
        label: t('listen.phonon.token_label'),
        text: t('listen.phonon.token_text'),
        action: t('listen.phonon.install'),
        set: async (value) => {
          const answer = await api<ListenServer & { ok: boolean; output?: string }>('/api/listen/token', { value });
          if (answer.ok) setServer(answer);
          return { ok: answer.ok, output: answer.output };
        },
      })} />
  );
}
