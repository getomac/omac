import { type MouseEvent, type PointerEvent, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from './i18n.ts';
import { Button } from './Button.tsx';
import { type FileLink, fileLink, standaloneDisplay } from './attachmentLink.ts';
import { Glyph } from './icons.tsx';

export type ViewedImage = { url: string; name: string; download?: string };

const VIEWER_STATE = 'omacImageViewer';
const SWIPE_PX = 50;

// Opens IMAGES at AT in the viewer: a history entry of its own, so the back gesture closes it like Close does.
export function useImageViewer() {
  const [open, setOpen] = useState<{ images: ViewedImage[]; at: number } | null>(null);
  const show = useCallback((images: ViewedImage[], at: number) => {
    if (!images.length) return;
    history.pushState({ ...history.state, [VIEWER_STATE]: true }, '');
    setOpen({ images, at: Math.max(0, Math.min(at, images.length - 1)) });
  }, []);
  const close = useCallback(() => setOpen(null), []);
  const viewer = open ? <ImageViewer images={open.images} at={open.at} onClose={close} /> : null;
  return { show, viewer };
}

// Images opened big over the cockpit, never in its place: the previous and next by the buttons, ← and → or a swipe, the
// counter when there are several; Close, Escape, a tap beside the image, a swipe down or Back close it.
export function ImageViewer({ images, at: opened, onClose }: { images: ViewedImage[]; at: number; onClose: () => void }) {
  const [at, setAt] = useState(opened);
  const closeButton = useRef<HTMLButtonElement>(null);
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  useEffect(() => setAt(opened), [opened]);
  const image = images[Math.min(at, images.length - 1)];
  const several = images.length > 1;
  const step = useCallback((by: number) => setAt((now) => (now + by + images.length) % images.length), [images.length]);
  const leave = useCallback(() => (history.state?.[VIEWER_STATE] ? history.back() : onClose()), [onClose]);
  useEffect(() => {
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') leave();
      else if (event.key === 'ArrowLeft' && several) step(-1);
      else if (event.key === 'ArrowRight' && several) step(1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('popstate', onClose);
    document.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('popstate', onClose);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onClose, leave, step, several]);
  useEffect(() => {
    if (!several) return;
    for (const by of [1, -1]) new Image().src = images[(at + by + images.length) % images.length].url;
  }, [at, images, several]);
  if (!image) return null;
  const link: FileLink = fileLink(image.download ?? image.name, standaloneDisplay());
  const besideImage = (event: MouseEvent) => {
    if (swiped.current) swiped.current = false;
    else if (!(event.target as Element).closest('img, a, button')) leave();
  };
  const press = (event: PointerEvent) => {
    pressed.current = event.pointerType === 'mouse' ? null : { x: event.clientX, y: event.clientY };
  };
  const release = (event: PointerEvent) => {
    const from = pressed.current;
    pressed.current = null;
    if (!from) return;
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    swiped.current = Math.hypot(dx, dy) > SWIPE_PX;
    if (several && Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
    else if (dy > SWIPE_PX * 2 && dy > Math.abs(dx)) leave();
  };
  return createPortal(
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={image.name} onClick={besideImage}>
      <div className="lightbox-bar">
        <span className="lightbox-name">{image.name}</span>
        {several ? (
          <span className="lightbox-steps">
            <Button tone="ghost" className="lightbox-step" aria-label={t('preview.previous')} title={t('preview.previous')} onClick={() => step(-1)}><Glyph name="back" /></Button>
            <span className="lightbox-count">{at + 1} / {images.length}</span>
            <Button tone="ghost" className="lightbox-step" aria-label={t('preview.next')} title={t('preview.next')} onClick={() => step(1)}><Glyph name="forward" /></Button>
          </span>
        ) : null}
        <a className="attachment-download" href={image.url} {...link}>{t('chat.file_download')}</a>
        <Button ref={closeButton} className="lightbox-close" onClick={leave}>{t('chat.image_close')}</Button>
      </div>
      <div className="lightbox-image" onPointerDown={press} onPointerUp={release} onPointerCancel={() => (pressed.current = null)}>
        <img key={image.url} src={image.url} alt={image.name} draggable={false} />
      </div>
    </div>,
    document.body,
  );
}

// A row of thumbnails, each opening the viewer on the whole row from itself.
export function ImageStrip({ images, label }: { images: ViewedImage[]; label?: string }) {
  const { show, viewer } = useImageViewer();
  if (!images.length) return null;
  return (
    <div className="image-strip" role="group" aria-label={label}>
      {images.map((image, index) => (
        <button key={image.url} type="button" className="image-strip-thumb" title={t('chat.image_open')} onClick={() => show(images, index)}>
          <img src={image.url} alt={image.name} loading="lazy" decoding="async" />
        </button>
      ))}
      {viewer}
    </div>
  );
}
