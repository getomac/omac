#!/usr/bin/env node
// omac — draws the brand images from apps/ios/assets/icon.svg, the logo of the cockpit's rail:
// packages/cockpit/serve/web/icon.png and icon-256.png (home screen and manifest; icon-256.png is also the iPhone app's
// www/mark.png and ShareExtension/mark.png),
// packages/cockpit/serve/web/splash.png (the in-page splash: the logo, omac and the live dot) and one launch image
// per screen and orientation, then prints the apple-touch-startup-image links of web/index.html.
// Needs playwright-core and a Chromium (OMAC_CAPTURE_BROWSER), like the cockpit captures.
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const launchDir = __dirname;
const webDir = path.join(launchDir, '..');
const iosDir = path.join(webDir, '..', '..', '..', '..', 'apps', 'ios');
const source = fs.readFileSync(path.join(iosDir, 'assets', 'icon.svg'), 'utf8');
// In the page itself: a recent Chrome refuses a file:// font to a page set by setContent, and draws another one silently.
const inter = fs.readFileSync(path.join(webDir, 'fonts', 'Inter-latin.woff2')).toString('base64');

const ground = '#0b0c0e';
const live = '#4cb782';

const screens = [
  [375, 667, 2, 'iPhone SE, 8'],
  [414, 736, 3, 'iPhone 8 Plus'],
  [375, 812, 3, 'iPhone X, XS, 11 Pro, 12 mini, 13 mini'],
  [414, 896, 2, 'iPhone XR, 11'],
  [414, 896, 3, 'iPhone XS Max, 11 Pro Max'],
  [390, 844, 3, 'iPhone 12, 13, 14, 16e'],
  [428, 926, 3, 'iPhone 12 Pro Max, 13 Pro Max, 14 Plus'],
  [393, 852, 3, 'iPhone 14 Pro, 15, 15 Pro, 16'],
  [430, 932, 3, 'iPhone 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus'],
  [402, 874, 3, 'iPhone 16 Pro, 17, 17 Pro'],
  [420, 912, 3, 'iPhone Air'],
  [440, 956, 3, 'iPhone 16 Pro Max, 17 Pro Max'],
  [768, 1024, 2, 'iPad 9.7, iPad mini 5'],
  [744, 1133, 2, 'iPad mini 6, 7'],
  [810, 1080, 2, 'iPad 10.2'],
  [834, 1112, 2, 'iPad Air 3, iPad Pro 10.5'],
  [820, 1180, 2, 'iPad 10, 11, iPad Air 4, 5, 11'],
  [834, 1194, 2, 'iPad Pro 11'],
  [834, 1210, 2, 'iPad Pro 11 M4, M5'],
  [1024, 1366, 2, 'iPad Pro 12.9'],
  [1032, 1376, 2, 'iPad Pro 13, iPad Air 13'],
];

// The logo alone: icon.svg framed on its tile, without its ground (hidden by the page's CSS), so what is behind shows
// through the o.
const logo = (size) => source.replace(/viewBox="[^"]*" width="\d+" height="\d+"/, `viewBox="103 103 307 307" width="${size}" height="${size}"`);

const page = (body, background = 'transparent') => `<!doctype html><html><head><style>
@font-face { font-family: "Inter"; font-weight: 100 900; src: url("data:font/woff2;base64,${inter}") format("woff2"); }
html, body { margin: 0; background: ${background}; }
.splash { display: inline-flex; align-items: center; height: 56px;
  font: 600 44px/1 "Inter", sans-serif; letter-spacing: -.8px; color: #e8e9ec; -webkit-font-smoothing: antialiased; }
svg #ground { display: none; }
.splash svg { flex: none; margin-right: 14px; }
.splash i { width: 12px; height: 12px; border-radius: 50%; background: ${live}; margin: 8px 0 0 8px; }
.center { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; }
</style></head><body>${body}</body></html>`;

const splash = `<div class="splash">${logo(56)}<span>omac</span><i></i></div>`;

async function shot(browser, { html, width, height, scale = 1, file, transparent = false, element }) {
  const tab = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await tab.setContent(html);
  await tab.evaluate(() => document.fonts.ready);
  if (element) await tab.locator(element).screenshot({ path: file, omitBackground: transparent });
  else await tab.screenshot({ path: file, omitBackground: transparent });
  await tab.close();
}

(async () => {
  const browser = await chromium.launch(process.env.OMAC_CAPTURE_BROWSER ? { executablePath: process.env.OMAC_CAPTURE_BROWSER } : {});
  // iOS and the manifest round the icon themselves: the logo sits on the ground, 60 % of the side.
  const homeIcon = (size) => page(`<div class="center">${logo(Math.round(size * .6))}</div>`, ground);
  await shot(browser, { html: homeIcon(512), width: 512, height: 512, file: path.join(webDir, 'icon.png') });
  await shot(browser, { html: homeIcon(256), width: 256, height: 256, file: path.join(webDir, 'icon-256.png') });
  for (const mark of ['www/mark.png', 'ios/App/ShareExtension/mark.png']) fs.copyFileSync(path.join(webDir, 'icon-256.png'), path.join(iosDir, mark));
  await shot(browser, { html: page(splash), width: 400, height: 100, scale: 3, file: path.join(webDir, 'splash.png'), transparent: true, element: '.splash' });
  for (const [cssWidth, cssHeight, ratio, devices] of screens) {
    const query = `(device-width: ${cssWidth}px) and (device-height: ${cssHeight}px) and (-webkit-device-pixel-ratio: ${ratio})`;
    const portrait = `${cssWidth * ratio}x${cssHeight * ratio}`;
    const landscape = `${cssHeight * ratio}x${cssWidth * ratio}`;
    const html = page(`<div class="center">${splash}</div>`, ground);
    await shot(browser, { html, width: cssWidth, height: cssHeight, scale: ratio, file: path.join(launchDir, `${portrait}.png`) });
    await shot(browser, { html, width: cssHeight, height: cssWidth, scale: ratio, file: path.join(launchDir, `${landscape}.png`) });
    console.log(`<!-- ${devices} -->`);
    console.log(`<link rel="apple-touch-startup-image" media="${query} and (orientation: portrait)" href="/launch/${portrait}.png">`);
    console.log(`<link rel="apple-touch-startup-image" media="${query} and (orientation: landscape)" href="/launch/${landscape}.png">`);
  }
  await browser.close();
  if (!fs.existsSync(path.join(webDir, 'splash.png'))) process.exit(1);
})();
