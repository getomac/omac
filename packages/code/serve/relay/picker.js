// omac — loaded by listener.js when the cockpit starts the pick mode, gone when it stops: highlights the element under
// the pointer, and a tap or click chooses it (the page's own click, submit and key handlers are held meanwhile).
const NAMES = ['font-size', 'font-weight', 'color', 'background-color', 'display', 'padding', 'margin', 'width', 'height'];
const SHOT_MS = 3000;
let overlay = null;
let report = null;
let off = [];

const clip = (text, size) => (text.length > size ? `${text.slice(0, size)}…` : text);

async function selectorOf(element) {
  try {
    const { finder } = await import('/__omac/finder.js');
    return finder(element, { timeoutMs: 500 });
  } catch {
    return element.tagName.toLowerCase();
  }
}

function pathOf(element) {
  const parts = [];
  for (let node = element; node && node.nodeType === 1 && parts.length < 6; node = node.parentElement) {
    let part = node.tagName.toLowerCase();
    if (node.id) part += `#${node.id}`;
    else if (node.classList.length) part += `.${[...node.classList].slice(0, 2).join('.')}`;
    parts.unshift(part);
  }
  return parts.join(' > ');
}

async function shotOf(element) {
  try {
    const { toPng } = await import('/__omac/html-to-image.js').then(() => ({ toPng: window.htmlToImage.toPng }));
    return await Promise.race([toPng(element, { cacheBust: false, pixelRatio: 1 }), new Promise((resolve) => setTimeout(() => resolve(''), SHOT_MS))]);
  } catch {
    return '';
  }
}

async function describe(element) {
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const attributes = {};
  for (const attribute of element.attributes) {
    if (attribute.name === 'id' || attribute.name === 'class' || attribute.name === 'style' || attribute.name.startsWith('data-') || ['aria-label', 'href', 'src', 'alt', 'type', 'name', 'role', 'placeholder'].includes(attribute.name)) {
      attributes[attribute.name] = clip(attribute.value, 200);
    }
  }
  return {
    selector: await selectorOf(element),
    tag: element.tagName.toLowerCase(),
    text: clip((element.innerText || element.textContent || '').trim().replace(/\s+/g, ' '), 200),
    attributes,
    path: pathOf(element),
    styles: Object.fromEntries(NAMES.map((name) => [name, style.getPropertyValue(name)])),
    rect: { x: box.x, y: box.y, width: box.width, height: box.height },
    viewport: { width: window.innerWidth, height: window.innerHeight, ratio: window.devicePixelRatio },
    href: location.href,
  };
}

function place(element) {
  if (!overlay || !element) return;
  const box = element.getBoundingClientRect();
  Object.assign(overlay.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, display: 'block' });
}

const targetOf = (event) => {
  const element = event.target;
  return element && element.nodeType === 1 && element !== overlay ? element : null;
};

export function stop() {
  for (const remove of off) remove();
  off = [];
  overlay?.remove();
  overlay = null;
  report = null;
}

export function start(send) {
  stop();
  report = send;
  overlay = document.createElement('div');
  overlay.setAttribute('data-omac-overlay', '');
  overlay.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;display:none;box-sizing:border-box;outline:2px solid #3b82f6;background:rgba(59,130,246,.18);';
  document.documentElement.appendChild(overlay);
  const on = (type, handler) => {
    document.addEventListener(type, handler, true);
    off.push(() => document.removeEventListener(type, handler, true));
  };
  const hold = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  on('pointermove', (event) => place(targetOf(event)));
  on('pointerdown', hold);
  on('pointerup', hold);
  on('mousedown', hold);
  on('mouseup', hold);
  on('submit', hold);
  on('keydown', (event) => {
    if (event.key !== 'Escape') return;
    hold(event);
    report({ type: 'stopped' });
    stop();
  });
  on('click', async (event) => {
    hold(event);
    const element = targetOf(event);
    if (!element) return;
    place(element);
    const pick = await describe(element);
    const png = await shotOf(element);
    report({ type: 'picked', pick: { ...pick, png } });
  });
  report({ type: 'started' });
}
