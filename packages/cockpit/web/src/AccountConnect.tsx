import { useEffect, useRef, useState } from 'react';
import { toast } from './api.ts';
import { t } from './i18n.ts';
import { Button } from './Button.tsx';
import { Loader } from './Loader.tsx';
import { secretCall } from './Secret.tsx';
import { loadSettings, reloadSettings, settingCall } from './settings.ts';
import { accountName, parseConnection, type Connection } from './accountConnect.ts';
import './AccountConnect.css';

const ROUNDS = 500;
const EVERY_MS = 2000;

// The card of a sign-in in progress: the link to open and the field for the code Claude shows
// after you allow access.
export function ConnectCard({ title, connection, sent, onSend, onCancel, onClose }: {
  title: string;
  connection: Connection | null;
  sent: boolean;
  onSend: (code: string) => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  const [code, setCode] = useState('');
  const ended = connection && connection.state !== 'running';
  const waiting = !connection || (!connection.url && !ended);
  const endedText = !connection ? '' : connection.state === 'timeout' ? t('pool.connect_timeout') : connection.state === 'cancelled' ? t('pool.connect_cancelled') : t('pool.connect_failed');
  return (
    <div className="connect-card" role="group" aria-label={title}>
      <h4>{title}</h4>
      {ended ? (
        <>
          <p className="none bad">{endedText}</p>
          {connection.output && connection.state === 'failed' ? <pre className="console">{connection.output}</pre> : null}
          <div className="connect-actions"><Button onClick={onClose}>{t('pool.connect_close')}</Button></div>
        </>
      ) : (
        <>
          {waiting ? <p className="none"><Loader label={t('pool.connect_starting')} /></p> : null}
          {connection?.url ? (
            <p>
              {t('pool.connect_link_before')} <a href={connection.url} target="_blank" rel="noopener noreferrer">{t('pool.connect_link_text')}</a>
              {connection.code ? <>{t('pool.connect_device')} <strong className="mono">{connection.code}</strong></> : t('pool.connect_link_after')}
            </p>
          ) : null}
          {connection?.url && connection.prompt ? (
            <form
              className="connect-code"
              onSubmit={(event) => {
                event.preventDefault();
                if (!code.trim() || sent) return;
                onSend(code.trim());
                setCode('');
              }}
            >
              <input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder={t('pool.connect_code')}
                aria-label={t('pool.connect_code')}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                disabled={sent}
              />
              <Button tone="primary" type="submit" disabled={sent || !code.trim()}>{t('pool.connect_send')}</Button>
            </form>
          ) : null}
          {sent ? <p className="none"><Loader label={t('pool.connect_sent')} /></p> : null}
          {connection?.error ? <p className="none bad">{connection.error}</p> : null}
          <div className="connect-actions"><Button tone="ghost" onClick={onCancel}>{t('pool.connect_cancel')}</Button></div>
        </>
      )}
    </div>
  );
}

type Session = { id: string; title: string; name: string };
export type Reconnect = { agent: string; dir: string; nonce: number };

// Connect an account to the pool: an agent and a name, then the card; or the Reconnect of a line of the pool.
const providers = { claude: 'Claude', codex: 'Codex' };
type Provider = keyof typeof providers;
type Agent = { name: string; installed: boolean };

export function AccountConnect({ agents, reconnect }: { agents: Agent[]; reconnect: Reconnect | null }) {
  const [selected, setSelected] = useState<Provider | null>(null);
  const choices = Object.keys(providers) as Provider[];
  const agent = selected ?? choices.find(key => agents.some(item => item.name === key && item.installed)) ?? 'claude';
  const provider = agents.find(item => item.name === agent);
  const [name, setName] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [sent, setSent] = useState(false);
  const handled = useRef(0);

  const begin = async (verb: string, args: string[], title: string, label: string) => {
    const result = await settingCall(verb, args);
    const id = (result?.output ?? '').split('\n').map((line: string) => line.split('\t')).find((row: string[]) => row[0] === 'id')?.[1];
    if (!id) return;
    setConnection(null);
    setSent(false);
    setSession({ id, title, name: label });
  };
  const connect = async () => {
    const label = name.trim();
    if (!label || !provider?.installed) return;
    await begin('pool-connect', [agent, label], t('pool.connect_title', { agent, name: label }), label);
    setName('');
  };
  useEffect(() => {
    if (!reconnect || reconnect.nonce === handled.current) return;
    handled.current = reconnect.nonce;
    const label = accountName(reconnect.agent, reconnect.dir);
    void begin('pool-reconnect', [reconnect.agent, reconnect.dir], reconnect.dir ? t('pool.connect_title', { agent: reconnect.agent, name: label }) : t('pool.connect_title_default', { agent: reconnect.agent }), label);
  }, [reconnect]);

  const id = session?.id;
  useEffect(() => {
    if (!id) return;
    let alive = true;
    const run = async () => {
      for (let round = 0; round < ROUNDS && alive; round++) {
        const result = await settingCall('pool-connect-show', [id]);
        if (!alive) return;
        if (!result) return;
        const next = parseConnection(result.output);
        if (next.state === 'done') {
          toast(t('pool.connect_done', { name: session?.name ?? id }));
          setSession(null);
          reloadSettings();
          return;
        }
        setConnection(next);
        if (next.state !== 'running') return;
        if (next.error) setSent(false);
        await new Promise((resolve) => setTimeout(resolve, EVERY_MS));
      }
    };
    void run();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const send = async (code: string) => {
    if (!session) return;
    setSent(true);
    const result = await secretCall('pool-connect-code', [session.id], code).catch(() => null);
    if (!result?.ok) {
      setSent(false);
      toast(result?.output || t('settings.call_failed', { verb: 'pool-connect-code' }), true);
    }
  };
  const cancel = async () => {
    if (session) await settingCall('pool-connect-cancel', [session.id]);
    setSession(null);
  };

  if (session) {
    return <ConnectCard title={session.title} connection={connection} sent={sent} onSend={(code) => void send(code)} onCancel={() => void cancel()} onClose={() => setSession(null)} />;
  }
  return (
    <form className="connect-form" onSubmit={(event) => { event.preventDefault(); void connect(); }}>
      <select value={agent} aria-label={t('pool.connect_agent')} onChange={(event) => setSelected(event.target.value as Provider)}>
        {choices.map((choice) => <option key={choice} value={choice}>{providers[choice]}</option>)}
      </select>
      {!provider?.installed ? (
        <div className="connect-card" role="status">
          <p>{provider ? t('pool.connect_missing', { agent: providers[agent] }) : t('pool.connect_config', { agent })}</p>
          {provider && agent === 'codex' ? <p><code>npm install -g @openai/codex</code></p> : null}
          <button type="button" className="secondary sm" onClick={() => void loadSettings()}>{t('top.refresh')}</button>
        </div>
      ) : (
        <>
          <input
            value={name}
            onChange={(event) => setName(event.target.value.toLowerCase())}
            placeholder={t('pool.connect_name')}
            aria-label={t('pool.connect_name')}
            maxLength={31}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          <Button type="submit" disabled={!name.trim()}>{t('pool.connect')}</Button>
        </>
      )}
    </form>
  );
}
