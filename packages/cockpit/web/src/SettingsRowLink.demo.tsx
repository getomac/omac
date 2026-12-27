import type { Demo } from './ds/demos.ts';
import { t } from './i18n.ts';
import { Row, SectionHead, Select, Seg } from './SettingsRows.tsx';

const none = () => {};
const model = (label: string, value: string) => <Select value={value} options={[[value, value]]} label={label} shown={<span>{value}</span>} onPick={none} logo />;

export const settingsRowLinkDemos: Demo[] = [
  {
    id: 'settings-row-link', title: 'A link to one setting',
    note: "What /settings?item=omac:agents-modeles-claude-coder-model opens (#1898), the link the settings map gives a companion: the group, the row scrolled to the middle and lit a moment in --accent-tint, then faded back (--motion-slow). A row folded in « Advanced » opens it first.",
    render: () => (
      <section className="rg-sec">
        <SectionHead title={t('rg.modeles')} note={t('rg.modeles.note')} />
        <div className="rg-card">
          <Row label={t('rg.code_model')} hint={t('rg.code_model.hint')}>{model(t('rg.code_model'), 'Opus 5.5')}</Row>
          <Row label={t('rg.planner_model')} hint={t('rg.planner_model.hint')}>{model(t('rg.planner_model'), 'Opus 5.5')}</Row>
          <Row label={t('rg.coder_model')} className="lit">{model(t('rg.coder_model'), 'Sonnet 5.5')}</Row>
          <Row label={t('rg.effort')} hint={t('rg.effort.hint')}><Seg value="high" label={t('rg.effort')} onPick={none} choices={['low', 'medium', 'high', 'xhigh', 'max'].map((one) => [one, one])} /></Row>
        </div>
      </section>
    ),
  },
];
