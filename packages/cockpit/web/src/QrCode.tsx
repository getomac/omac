import { useMemo } from 'react';
import { encode } from 'uqr';

// A QR code drawn in the page (uqr), with nothing to install on omac's machine: black on white in every theme, its quiet
// zone inside its box. TEXT stays here: it often holds a device's token.
export function QrCode({ text, label, className }: { text: string; label: string; className?: string }) {
  const { path, size } = useMemo(() => {
    const code = encode(text, { border: 2 });
    return { size: code.size, path: code.data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join('') };
  }, [text]);
  return (
    <svg className={['qr', className].filter(Boolean).join(' ')} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <path d={path} fill="#000" />
    </svg>
  );
}
