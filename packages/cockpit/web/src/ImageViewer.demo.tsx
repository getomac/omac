import { ImageStrip } from './ImageViewer.tsx';
import type { Demo } from './ds/demos.ts';

const screen = (title: string, width: number, height: number, tint: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#f4f6fa"/><rect x="0" y="0" width="${width}" height="${Math.round(height / 9)}" fill="${tint}"/><rect x="${width * 0.06}" y="${height * 0.2}" width="${width * 0.88}" height="${height * 0.14}" rx="10" fill="#dfe5f0"/><rect x="${width * 0.06}" y="${height * 0.4}" width="${width * 0.42}" height="${height * 0.5}" rx="10" fill="#e6ebf3"/><rect x="${width * 0.52}" y="${height * 0.4}" width="${width * 0.42}" height="${height * 0.5}" rx="10" fill="#e6ebf3"/><text x="${width / 2}" y="${height * 0.29}" text-anchor="middle" font-family="sans-serif" font-size="${Math.round(width / 28)}" fill="#445">${title}</text></svg>`)}`;

const images = [
  { url: screen('wide.png', 1440, 900, '#3b6ef5'), name: 'wide.png' },
  { url: screen('phone.png', 390, 844, '#3b6ef5'), name: 'phone.png' },
  { url: screen('checkout.png', 1280, 800, '#1f9d6b'), name: 'checkout.png' },
];

export const imageViewerDemos: Demo[] = [
  {
    id: 'image-viewer', title: 'Image viewer', note: 'The captures an agent hands over (omac report --file, the Captures tab, an inbox message): thumbnails that open the viewer over the cockpit. Previous and next by the buttons, ← and → or a swipe; the counter when there are several; Close, Escape, a tap beside the image, a swipe down or Back close it. Download keeps the file.',
    render: () => <ImageStrip images={images} label="Captures" />,
  },
];
