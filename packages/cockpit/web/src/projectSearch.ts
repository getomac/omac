// omac — the projects the picker lists (ProjectPicker.tsx, #2011), pure: the pinned ones first in their order, then the
// others by name; while something is typed, those whose name holds every word of it, accents and case aside.
import { folded } from './commandPalette.ts';

export function pickerProjects(names: string[], pinned: string[], query = ''): string[] {
  const known = new Set(names);
  const pins = pinned.filter((name) => known.has(name));
  const ordered = [...pins, ...names.filter((name) => !pins.includes(name)).sort((a, b) => a.localeCompare(b))];
  const words = folded(query).split(/\s+/).filter(Boolean);
  return ordered.filter((name) => words.every((word) => folded(name).includes(word)));
}
