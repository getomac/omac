import { type ReactNode, useRef } from 'react';
import { CardLeave, type Leave, answerCard, slid, useCardStore, useSlideOff } from './cardStore.tsx';
import './DecisionDeck.css';

// The card open in To do (#1743, #2015), on the page itself. Answered, it slides off, to the right when it accepts, to the
// left for any other answer (decisionDeck.ts), and ON_LEFT opens the next one as its slide ends, whatever the Core has
// said by then; not taken, it is back with the reason (ON_BACK). It is drawn as it was last until it is gone.
export type DeckItem = { key: string; root: string; node: ReactNode };

export function DecisionDeck({ card, label, onLeft, onBack }: { card: DeckItem; label: string; onLeft: (key: string) => void; onBack: (key: string) => void }) {
  const store = useCardStore();
  const front = useRef<HTMLDivElement>(null);
  const side = useSlideOff(front, card.key, () => {
    slid(store, card.key);
    onLeft(card.key);
  });
  const leave: Leave = async (answer, action, words) => {
    const back = () => onBack(card.key);
    try {
      const result = await answerCard(store, card.key, { answer, root: card.root, words }, action);
      if (result === false) back();
      return result;
    } catch (error) {
      back();
      throw error;
    }
  };
  return (
    <div className="decision-deck" role="region" aria-label={label}>
      <div key={card.key} ref={front} className={`deck-slot${side ? ` leave-${side}` : ''}`} data-depth={side ? undefined : 0} tabIndex={-1} inert={!!side} aria-hidden={side ? true : undefined}>
        <CardLeave.Provider value={leave}>{card.node}</CardLeave.Provider>
      </div>
    </div>
  );
}
