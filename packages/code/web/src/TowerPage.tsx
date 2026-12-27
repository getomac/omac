// omac — a page of the Agents' panel beside their list (#2045): the History, the loops. Wide, its bar over a list and the
// row picked, as the agents; a phone shows the list under a way back to the Agents, then the row opened over it.
import type { ReactNode, Ref } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { PanelToggle } from '@omac/cockpit/web/SidePanel.tsx';
import './AgentsTower.css';

// DETAIL: the row picked, null when none is; NOTHING: what the page says in its place (it is empty, or could not be read).
type TowerPageProps = { title: string; tabs?: ReactNode; wide: boolean; listRef?: Ref<HTMLElement>; list: ReactNode; detail: ReactNode; nothing?: ReactNode; onBack: () => void; onClose: () => void };

const Back = ({ label, onClick }: { label: string; onClick: () => void }) => <button type="button" className="mail-back tower-back" onClick={onClick}><Glyph name="back" />{label}</button>;

export function TowerPage({ title, tabs, wide, listRef, list, detail, nothing, onBack, onClose }: TowerPageProps) {
  if (wide) {
    return (
      <div className="tower wide">
        <header className="view-bar ld-bar tower-page-bar"><PanelToggle /><h1>{title}</h1>{tabs}</header>
        <div className="ld-body">
          <aside ref={listRef} className="ld-list tower-list" aria-label={title}>{list}</aside>
          <section className="ld-detail">{detail ?? nothing}</section>
        </div>
      </div>
    );
  }
  if (detail) return <div className="tower open"><Back label={title} onClick={onClose} /><section className="ld-detail">{detail}</section></div>;
  return (
    <div className="tower tower-page">
      <Back label={t('view.agents')} onClick={onBack} />
      <header className="view-bar tower-bar"><h1>{title}</h1>{tabs}</header>
      <aside className="ld-list tower-list" aria-label={title}>{list}{nothing}</aside>
    </div>
  );
}
