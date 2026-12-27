// omac — what the user typed in the browser of a task's agent (#2071), kept in this process's memory alone, to take it out
// of all the browser gives the agent or writes: answers, page and console files (Context.redactSecrets, browserPage.ts).

const HIDDEN = '<typed by the user>';
// A shorter value (one digit per box) is everywhere in a page: it is hidden on the lines of the fields only.
const ANYWHERE = 4;
const FIELD_LINE = /^(\s*- (?:textbox|searchbox|spinbutton|combobox)\b.*?: )(.+)$/gm;

const inJson = (text: string) => JSON.stringify(text).slice(1, -1);
const inUrl = (text: string) => {
  // A lone surrogate (half an emoji) has no address form.
  const whole = text.toWellFormed();
  const hex = (part: string) => `%${part.charCodeAt(0).toString(16).toUpperCase()}`;
  // A browser writes a quote of an address %27, which encodeURIComponent leaves; stricter encoders leave none of !'()*.
  const written = [encodeURIComponent(whole), encodeURI(whole)].flatMap((form) => [form, form.replaceAll("'", '%27'), form.replace(/[!'()*]/g, hex)]);
  const all = [...written, new URLSearchParams({ v: whole }).toString().slice(2)];
  return [...all, ...all.map((form) => form.replace(/%[0-9A-F]{2}/g, (part) => part.toLowerCase()))];
};
const inHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// The ways VALUE is written in an answer: itself, in JSON, in JSON in JSON, in an address or a form, in HTML, in YAML.
export function formsOf(value: string): string[] {
  const plain = [value, value.replace(/\s+/g, ' ').trim(), ...value.split(/\r?\n/).map((line) => line.trim())];
  const all = plain.flatMap((text) => [text, inJson(text), inJson(inJson(text)), ...inUrl(text), inHtml(text), inHtml(text).replaceAll('"', '&quot;'), text.replaceAll("'", "''")]);
  return [...new Set(all)].filter((text) => text.length >= ANYWHERE);
}

export class Typed {
  private values = new Set<string>();
  private now = '';
  private forms: string[] | null = [];

  // Before the text goes to the page: nothing it writes can come first.
  add(text: string) {
    this.now += text;
    this.forms = null;
  }
  erase() {
    const before = this.now;
    this.commit();
    this.now = [...before].slice(0, -1).join('');
  }
  commit() {
    this.field(this.now);
    this.now = '';
  }
  field(value: string) {
    if (!value) return;
    this.values.add(value);
    this.forms = null;
  }
  get any() {
    return !!this.now || this.values.size > 0;
  }
  mask(text: string): string {
    if (!this.any) return text;
    const values = [...this.values, ...(this.now ? [this.now] : [])];
    // The longest first: a value that holds another is hidden whole.
    this.forms ??= [...new Set(values.flatMap(formsOf))].sort((a, b) => b.length - a.length);
    let out = text;
    for (const form of this.forms) out = out.replaceAll(form, HIDDEN);
    const short = new Set(values.filter((value) => value.length < ANYWHERE));
    if (!short.size) return out;
    return out.replace(FIELD_LINE, (line, head: string, value: string) => (short.has(value.trim().replace(/^(["'])(.*)\1$/, '$2')) ? `${head}${HIDDEN}` : line));
  }
}
