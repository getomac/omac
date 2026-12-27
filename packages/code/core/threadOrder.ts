// omac — the order of a companion's threads (#2073), the one rule of the Core and of the cockpit: yours, which no message, no
// question and no rest changes. The threads you never placed come first, the last born on top; then those in the place
// they were given, where one closed keeps its own. No import: the page bundles this file as the server runs it.

// KEY: a thread's id, or the id of the message that opened one of the main conversation.
export type Placed = { key: string; born: number; place?: number };

export const byPlace = (a: Omit<Placed, 'key'>, b: Omit<Placed, 'key'>) => (a.place ?? -1) - (b.place ?? -1) || b.born - a.born;
export const inOrder = (threads: Placed[]): string[] => [...threads].sort(byPlace).map((one) => one.key);

// ORDER with THREAD just above BEFORE, or last when BEFORE is ''; null when one of them is not in it.
export function movedOrder(order: string[], thread: string, before: string): string[] | null {
  if (!order.includes(thread) || (before && !order.includes(before))) return null;
  if (before === thread) return order;
  const rest = order.filter((one) => one !== thread);
  rest.splice(before ? rest.indexOf(before) : rest.length, 0, thread);
  return rest;
}

// What a thread put just under THREAD goes above, '' when it is the last.
export const under = (order: string[], thread: string): string => order[order.indexOf(thread) + 1] ?? '';

// What THREAD goes above to pass the next one of those LISTED, up (-1) or down (1); null when there is none.
export function stepOf(order: string[], listed: string[], thread: string, step: -1 | 1): string | null {
  const next = listed[listed.indexOf(thread) + step];
  if (!listed.includes(thread) || next === undefined) return null;
  return step < 0 ? next : under(order, next);
}
