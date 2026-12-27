// A page an agent shows in the chat (omac report --view): its HTML in a sandboxed frame. Its scripts
// run in an origin of their own (no allow-same-origin), so they read nothing of the cockpit, and its
// policy loads nothing from the network. It gets the cockpit's colours and fonts as CSS variables.
const POLICY = "default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'";
export const SHARED = ['--ground', '--surface', '--surface-alt', '--ink', '--secondary', '--dim', '--line', '--accent', '--good', '--warn', '--bad', '--text', '--mono', '--radius'];

export function guardedPage(html: string, variables: Record<string, string>, dark: boolean) {
  const values = Object.entries(variables).map(([name, value]) => `${name}: ${value};`).join(' ');
  const head = `<meta http-equiv="Content-Security-Policy" content="${POLICY}"><style>:root { color-scheme: ${dark ? 'dark' : 'light'}; ${values} }</style>`;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? '';
  return doctype + head + html.slice(doctype.length);
}

