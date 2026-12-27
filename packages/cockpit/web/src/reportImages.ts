// The images an omac report call handed over (its --file names, transcript.ts reportFiles), found among the files kept in
// the task's proof folder: omac report stores each as file-TIME-N-NAME (packages/code/lib/proof.sh), NAME cleaned as below. When the same
// name was handed over several times, the copy stored at or right after the call's time, else the latest.
import { inlineImage } from './attachmentLink.ts';

const STORED = /^file-([0-9]+)-[0-9]+-(.+)$/;

export const storedName = (name: string) => (name.split('/').pop() ?? '').replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[.-]*/, '').slice(0, 80);

export function reportImages(files: string[], at: number | undefined, kept: string[]): string[] {
  const stored = [...new Set(kept)].flatMap((file) => {
    const match = STORED.exec(file);
    return match ? [{ file, time: Number(match[1]), name: match[2] }] : [];
  });
  const found: string[] = [];
  for (const name of files) {
    if (!inlineImage(name)) continue;
    const copies = stored.filter((one) => one.name === storedName(name)).sort((a, b) => a.time - b.time);
    if (!copies.length) continue;
    const after = at === undefined ? undefined : copies.find((one) => one.time >= Math.floor(at));
    const chosen = (after ?? copies[copies.length - 1]).file;
    if (!found.includes(chosen)) found.push(chosen);
  }
  return found;
}
