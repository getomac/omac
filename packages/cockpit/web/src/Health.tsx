import { t, tn } from './i18n.ts';
import { sizeText } from './sizes.ts';
import { health, type HealthData, type HealthGauge } from './panels.ts';
import { useSelector } from './store.ts';
import { ui } from './ui.ts';

const MISSING = '—';

export function uptimeText(seconds: number | null) {
  if (seconds === null) return MISSING;
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  if (days) return t('health.uptime_days', { d: days, h: hours });
  return t('health.uptime_hours', { h: hours, m: Math.floor((seconds % 3600) / 60) });
}

const Gauge = ({ label, gauge, value, detail }: { label: string; gauge: HealthGauge | null; value: string; detail?: string }) => (
  <div className="usage-limit">
    <div className="usage-row">
      <span>{label}</span>
      <b>{gauge ? value : MISSING}</b>
    </div>
    <span className="meter">
      <span className={`meter-fill${gauge?.level === 'bad' ? ' bad' : gauge?.level === 'warn' ? ' warn' : ''}`} style={{ width: `${Math.max(0, Math.min(1, gauge?.ratio ?? 0)) * 100}%` }} />
    </span>
    <div className="usage-reset">{gauge && detail ? detail : ''}</div>
  </div>
);

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div className="usage-row">
    <span>{label}</span>
    <b>{value}</b>
  </div>
);

export function coresText(cpu: NonNullable<HealthData['cpu']>) {
  return cpu.quota ? t('health.cores_quota', { quota: Number(cpu.quota.toFixed(1)), cores: cpu.cores }) : t('health.cores', { cores: cpu.cores });
}

export function HealthCard({ data }: { data: HealthData | null }) {
  const percent = (gauge: HealthGauge | null) => (gauge ? t('usage.percent', { n: Math.round(gauge.ratio * 100) }) : MISSING);
  return (
    <>
      <div className="usage-hero">
        <b>{data?.host || MISSING}</b>
        <span>{data?.os || ''}</span>
      </div>
      <div className="usage-section">
        <div className="usage-label">{t('health.load')}</div>
        <Gauge label={t('health.cpu')} gauge={data?.cpu ?? null} value={percent(data?.cpu ?? null)} detail={data?.cpu ? coresText(data.cpu) : ''} />
        <Fact label={t('health.machine_load')} value={data?.cpu ? t('health.load_value', { a: data.cpu.load[0].toFixed(2), b: data.cpu.load[1].toFixed(2), c: data.cpu.load[2].toFixed(2), percent: Math.round((data.cpu.load[1] / data.cpu.cores) * 100) }) : MISSING} />
        <Gauge label={t('health.memory')} gauge={data?.memory ?? null} value={percent(data?.memory ?? null)} detail={data?.memory ? t('health.memory_detail', { used: sizeText(data.memory.used), total: sizeText(data.memory.total) }) : ''} />
        <Gauge label={t('health.swap')} gauge={data?.swap ?? null} value={percent(data?.swap ?? null)} detail={data?.swap ? t('health.memory_detail', { used: sizeText(data.swap.used), total: sizeText(data.swap.total) }) : ''} />
      </div>
      <div className="usage-section">
        <div className="usage-label">{t('health.disk')}</div>
        {data?.disks.length ? data.disks.map((disk) => (
          <Gauge key={disk.path} label={disk.path} gauge={disk} value={percent(disk)} detail={t('health.disk_detail', { free: sizeText(disk.total - disk.used), total: sizeText(disk.total) })} />
        )) : <Fact label={t('health.disk')} value={MISSING} />}
      </div>
      <div className="usage-section">
        <Fact label={t('health.uptime')} value={uptimeText(data?.uptime ?? null)} />
        <Fact label={t('health.agents')} value={data?.agents === null || !data ? MISSING : tn('health.agents_count', data.agents)} />
        <Fact label={t('health.docker')} value={data?.docker === null || !data ? MISSING : tn('health.containers', data.docker)} />
        <Fact label={t('health.stacks')} value={data?.stacks == null ? MISSING : String(data.stacks)} />
        <Fact label={t('health.builds')} value={data?.builds == null ? MISSING : String(data.builds)} />
      </div>
    </>
  );
}

export function HealthPanel() {
  const panel = useSelector(ui, (state) => state.panel);
  const data = useSelector(health, (state) => state.data);
  return (
    <div id="health-panel" hidden={panel !== 'health'} onClick={(event) => event.stopPropagation()}>
      {panel === 'health' ? (
        <>
          <div className="jobs-head">
            <b>{t('health.heading')}</b>
          </div>
          <HealthCard data={data} />
        </>
      ) : null}
    </div>
  );
}
