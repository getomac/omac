// Which mounted bar shows the player (#1889): the bar of the conversation read, failed or read aloud. While a reply is
// being read, the first bar mounted shows it when that conversation is not open, so it can be paused anywhere; a failure
// or « Read aloud » waiting shows only in its own conversation, never in another one opened later.
export type Bar = { id: string; chat: string };
export type Reading = { current: { chat: string } | null; failed: { chat: string } | null; auto: { chat: string } | null };

export function barOwner(mounted: Bar[], now: Reading): string | null {
  const reading = now.current?.chat ?? now.failed?.chat ?? now.auto?.chat ?? '';
  if (!reading || reading === 'settings') return null;
  const own = mounted.find((bar) => bar.chat === reading);
  if (own) return own.id;
  return now.current ? (mounted[0]?.id ?? null) : null;
}
