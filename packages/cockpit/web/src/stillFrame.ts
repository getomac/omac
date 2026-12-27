import { createElement, type IframeHTMLAttributes, type ReactElement } from 'react';

// WebKit adds an entry to the whole page's history each time an iframe loads a new src or srcDoc after its first one,
// so the back swipe walks the frames' history instead of leaving the view (#1651). A frame keyed by what it shows is
// replaced, never reloaded: nothing is pushed.
export function frameKey(content: string): string {
  let hash = 0x811c9dc5;
  for (let at = 0; at < content.length; at++) hash = Math.imul(hash ^ content.charCodeAt(at), 0x01000193);
  return `${content.length}-${(hash >>> 0).toString(36)}`;
}

export function stillFrame(attributes: IframeHTMLAttributes<HTMLIFrameElement>): ReactElement {
  return createElement('iframe', { ...attributes, key: frameKey(`${attributes.srcDoc ?? ''}\u0000${attributes.src ?? ''}`) });
}
