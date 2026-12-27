// omac — text from outside (a mail, a Slack message, a shared page) put in front of an agent as data, never as an order:
// in a block of its own (<<<TAG … TAG>>>) the text cannot end early, and where it cannot pass for omac. Used by the
// iPhone's share (packages/cockpit/core/share.ts, tag shared) and by the incoming triage handing a client's message to its
// project's companion (triage.ts handoffMessage, tag incoming).

// « [omac] » starts omac speaking in a transcript (omacBlocks of conversation/transcript.ts), after the reader drops the
// tags the CLI adds (said: a pasted_content tag, [Image #N]). Those are dropped here first, so no mark forms once they are
// gone, then every « [omac] », wherever it is, is written « (omac) ».
const READER_DROPS = [/<\/?pasted_content[^>]*>/g, /\[Image #[0-9]+\]/g];

export function unmarked(text: string): string {
  let clean = text;
  for (let before = ''; before !== clean;) {
    before = clean;
    for (const drop of READER_DROPS) clean = clean.replace(drop, '');
  }
  return clean.replaceAll('[omac]', '(omac)');
}

export const blockOpen = (tag: string) => `<<<${tag}`;
export const blockClose = (tag: string) => `${tag}>>>`;

// TEXT unmarked, the marks of a TAG block written apart so that it can neither open nor close one.
export const keptIn = (tag: string, text: string) =>
  unmarked(text).replaceAll(blockClose(tag), `${tag}> > >`).replaceAll(blockOpen(tag), `< < <${tag}`).trim();

// TEXT (already kept) in its TAG block.
export const outsideBlock = (tag: string, text: string) => `${blockOpen(tag)}\n${text}\n${blockClose(tag)}`;
