// Which screen a phone just linked opens on (#2096): how to keep omac on its home screen while it is in the browser, the
// notifications once it opens from that icon, '' for the cockpit (a computer, a phone linked otherwise, or all is done).
export type PhoneScreen = '' | 'linked' | 'notify';
export function phoneScreen({ linked, handheld, standalone, canNotify }: { linked: boolean; handheld: boolean; standalone: boolean; canNotify: boolean }): PhoneScreen {
  if (!linked || !handheld) return '';
  if (!standalone) return 'linked';
  return canNotify ? 'notify' : '';
}
