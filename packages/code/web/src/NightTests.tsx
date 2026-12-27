import { domains } from '@omac/cockpit/web/data.ts';
import type { MachineNote } from '@omac/cockpit/web/extend.tsx';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { openUrl } from '@omac/cockpit/web/shell.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { NightTests } from '@omac/cockpit/web/types.ts';

// The last night's test suite in this server's panel of the Machines view (#1496, #1772, packages/code/core/nightTests.ts):
// a red note when it failed, its date and the task that repairs it, « View » opening that task; nothing otherwise.
export function nightNote(night: NightTests): MachineNote | null {
  if (!night || night.running || night.green || night.code === null || night.code === 125) return null;
  const [, month, day] = night.night.split('-');
  return {
    tone: 'bad', title: night.failed ? tn('machines.note.night', night.failed) : t('machines.note.night_red'),
    sub: [`${day}/${month}`, night.issue ? t('night.repair', { issue: String(night.issue) }) : night.error].filter(Boolean).join(' · '),
    action: night.url ? { label: t('machines.see'), run: () => openUrl(night.url) } : undefined,
  };
}

export function useNightNote(): MachineNote | null {
  return nightNote(useSelector(domains, (state) => state.nightTests));
}
