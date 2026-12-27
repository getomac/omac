// How the chat links a file the agent hands over. A PNG, JPEG, WebP or GIF shows inline (the server
// serves those, and only those, inline; never an SVG, which can carry scripts). A home screen app has
// no back button: a link with `download` would replace the cockpit with the file's preview page, so
// there the file opens in a sheet of its own (target _blank) and the cockpit stays where it was.
const INLINE_IMAGE = /\.(png|jpe?g|webp|gif)$/i;

export const inlineImage = (stored: string) => INLINE_IMAGE.test(stored);

export type FileLink = { target?: '_blank'; rel?: 'noopener'; download?: string };

export const fileLink = (name: string, standalone: boolean): FileLink => (standalone ? { target: '_blank', rel: 'noopener' } : { download: name });

export const standaloneDisplay = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
