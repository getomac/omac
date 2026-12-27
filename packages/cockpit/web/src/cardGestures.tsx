import type { ReactNode } from 'react';
import { Button, type ButtonTone } from './Button.tsx';
import type { IconName } from './icons.tsx';

// A gesture of a decision card, the same whether the card is whole (a button in words), a row of a list (an icon) or in
// large (DecisionLarge.tsx). The first of a card moves things on. OPENS: it is not done from a row,
// which opens the card in large to read it, or on the field to write in. ASIDE: at the end of the buttons.
export type CardGesture = { key: string; label: string; icon: IconName; tone?: ButtonTone; disabled?: boolean; title?: string; opens?: 'card' | 'field'; aside?: boolean; run: () => void };

export const GestureButtons = ({ gestures, children }: { gestures: CardGesture[]; children?: ReactNode }) => (
  <>
    {gestures.map((one) => <Button key={one.key} tone={one.tone} className={one.aside ? 'decision-aside' : undefined} title={one.title} disabled={one.disabled} onClick={one.run}>{one.label}</Button>)}
    {children}
  </>
);
