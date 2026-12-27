// omac — the buttons of the card of a task's end, in order: the action its companion recommends leads, then the others that
// fit this end. Without a recommendation, close leads for a finished task, relaunch for a failure or a block.
export type EndingAction = 'relaunch' | 'close' | 'abandon';

export function endingOrder(end: string, recommended: string | undefined): EndingAction[] {
  const usual: EndingAction[] = end === 'finished' ? ['close', 'relaunch', 'abandon'] : ['relaunch', 'abandon'];
  const lead = (['relaunch', 'close', 'abandon'] as const).find((action) => action === recommended) ?? usual[0];
  return [lead, ...usual.filter((action) => action !== lead)];
}
