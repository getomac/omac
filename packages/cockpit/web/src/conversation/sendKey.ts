export type DraftKey = { key: string; shiftKey: boolean; isComposing?: boolean };

// Enter sends from a keyboard; on a touch screen it only breaks the line, and the send button sends.
export const submitsOnEnter = (event: DraftKey, touch: boolean) => event.key === 'Enter' && !event.shiftKey && !event.isComposing && !touch;

export const touchScreen = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
