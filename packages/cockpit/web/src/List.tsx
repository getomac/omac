import { Glyph } from './icons.tsx';
import { t } from './i18n.ts';
import type { ChipSpec } from './model.ts';
import { Swipe } from './Swipe.tsx';
import { drag, pickProject } from './ui.ts';

// The cockpit's generic list pieces: a fact chip, and a card with its title, project, status, chips and a swipe to clean.
export const Chip = ({ chip }: { chip: ChipSpec }) =>
  chip.url ? (
    <span
      className={`chip${chip.tone ? ` ${chip.tone}` : ''}`}
      role="link"
      tabIndex={0}
      title={chip.title}
      onClick={(event) => {
        event.stopPropagation();
        window.open(chip.url, '_blank', 'noopener');
      }}
    >
      {chip.icon ? <Glyph name={chip.icon} className="chip-icon" /> : null}
      {chip.text}
    </span>
  ) : (
    <span className={`chip${chip.tone ? ` ${chip.tone}` : ''}`} title={chip.title}>
      {chip.icon ? <Glyph name={chip.icon} className="chip-icon" /> : null}
      {chip.text}
    </span>
  );

// A task's facts as one quiet line: the agent's tone only colours the words, the status stays the card's one pill.
const DIFF = /^\+(\d+) −(\d+)$/;

export function Fact({ chip }: { chip: ChipSpec }) {
  const diff = DIFF.exec(chip.text);
  if (diff)
    return (
      <span className="fact diff" title={chip.title}>
        <span className="add">+{diff[1]}</span> <span className="del">−{diff[2]}</span>
      </span>
    );
  return <Chip chip={{ ...chip, tone: `fact${chip.tone ? ` ${chip.tone}` : ''}` }} />;
}

type PlainProps = {
  kind?: string;
  id?: string;
  picked?: boolean;
  disabled?: boolean;
  hint?: string;
  drag?: { id: string; from: string };
  title: string;
  number?: string;
  project?: string;
  status?: string;
  note?: string;
  chips?: (ChipSpec | null)[];
  toi?: boolean;
  removing?: boolean;
  cleanLabel?: string;
  onClean?: () => void;
  onPick: () => void;
  muted?: boolean;
  important?: boolean;
};

export function PlainCard({ kind, id, picked, disabled, hint, drag: dragSource, title, number, project, status, note, chips = [], toi, removing, cleanLabel, onClean, onPick, muted, important }: PlainProps) {
  const shown = chips.filter((chip): chip is ChipSpec => !!chip);
  const label = cleanLabel ?? t('card.clean_up');
  const card = (
    <button
      className={`card${picked ? ' picked' : ''}${removing ? ' removing' : ''}${muted ? ' muted' : ''}${important ? ' important' : ''}`}
      data-kind={kind}
      data-id={id}
      aria-disabled={removing || disabled ? 'true' : undefined}
      title={hint}
      onClick={() => !removing && !disabled && onPick()}
      draggable={dragSource ? true : undefined}
      onDragStart={(event) => {
        if (!dragSource) return;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', dragSource.id);
        drag.current = dragSource;
        event.currentTarget.classList.add('dragging');
      }}
      onDragEnd={(event) => {
        drag.current = null;
        event.currentTarget.classList.remove('dragging');
        document.querySelectorAll('.stage.drop').forEach((stage) => stage.classList.remove('drop'));
      }}
    >
      {project || status ? (
        <div className="top">
          {project ? (
            <>
              <span
                className="project"
                role="button"
                tabIndex={0}
                title={t('card.only_project', { project })}
                onClick={(event) => {
                  event.stopPropagation();
                  pickProject(project);
                }}
              >
                {project}
              </span>
            </>
          ) : null}
          {status ? <span className={`status${toi ? ' toi' : ''}`}>{status}</span> : null}
        </div>
      ) : null}
      {onClean && !removing ? (
        <span
          className="card-x"
          role="button"
          tabIndex={-1}
          title={label}
          aria-label={label}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onClean();
          }}
        >
          ✕
        </span>
      ) : null}
      <div className="heading">
        {number ? <span className="num">{`#${number} `}</span> : null}
        {title}
      </div>
      {note ? <div className="note">{note}</div> : null}
      {shown.some((chip) => chip.tone !== 'dim') ? (
        <div className="chips facts">
          {shown.filter((chip) => chip.tone !== 'dim').map((chip, index) => (
            <Fact key={index} chip={chip} />
          ))}
        </div>
      ) : null}
      {shown.some((chip) => chip.tone === 'dim') ? (
        <div className="chips">
          {shown.filter((chip) => chip.tone === 'dim').map((chip, index) => (
            <Chip key={index} chip={chip} />
          ))}
        </div>
      ) : null}
    </button>
  );
  return onClean ? (
    <Swipe swipe={{ label, run: onClean }} removing={!!removing}>
      {card}
    </Swipe>
  ) : (
    card
  );
}
