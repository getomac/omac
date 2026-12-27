export async function inOrder<T>(uploads: Promise<T | null>[], apply: (value: T) => void) {
  for (const upload of uploads) {
    const value = await upload;
    if (value !== null) apply(value);
  }
}

export function insertAt(body: string, at: number, markdown: string) {
  const cut = Math.min(at, body.length);
  const before = body.slice(0, cut);
  const line = `${before && !before.endsWith('\n') ? '\n' : ''}${markdown}\n`;
  return { body: before + line + body.slice(cut), next: cut + line.length };
}
