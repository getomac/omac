// Renders the app icon (1024 px, no alpha, as the App Store wants it) and the launch image from icon.svg.
// sharp is not a dependency of the app: npm i --no-save sharp, then
//   node assets/render.mjs assets/icon.svg ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png \
//     ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732.png   (copy it to the -1 and -2 variants)
import sharp from 'sharp';
const [svg, icon, splash] = process.argv.slice(2);
await sharp(svg).flatten({ background: '#0b0c0e' }).removeAlpha().png().toFile(icon);
// The splash: the mark alone (its tile, without the icon's margin) on the Void, small in the middle.
const big = await sharp(svg).png().toBuffer();
const mark = await sharp(await sharp(big).extract({ left: 206, top: 206, width: 614, height: 614 }).toBuffer()).resize(360).png().toBuffer();
await sharp({ create: { width: 2732, height: 2732, channels: 3, background: '#0b0c0e' } })
  .composite([{ input: mark, gravity: 'center' }]).png().toFile(splash);
