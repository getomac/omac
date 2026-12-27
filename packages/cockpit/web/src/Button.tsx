import type { ComponentPropsWithRef } from 'react';

export type ButtonTone = 'primary' | 'danger' | 'ghost';

// A button: secondary by default (raised), primary for the one action that moves things on, danger for what cannot be
// undone, ghost beside them.
export function Button({ tone, className, ...rest }: { tone?: ButtonTone } & ComponentPropsWithRef<'button'>) {
  return <button className={[tone ?? 'secondary', className].filter(Boolean).join(' ')} {...rest} />;
}
