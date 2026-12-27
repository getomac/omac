// The iOS shell's own decisions, run on Linux: the Core address read from what the user types, the settings the
// native side reads from capacitor.config.json, and the TestFlight script refusing to run without macOS.
//   node --test apps/ios/tests/shell.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CORE, STORAGE_KEY, readCoreAddress, savedCore } from '../www/core-address.js';

const app = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test('a pairing link keeps its token for the first opening, the origin alone is saved', () => {
  assert.deepEqual(readCoreAddress(' https://omac-core.tail1.ts.net:8443/#token=ab12 '), {
    origin: 'https://omac-core.tail1.ts.net:8443', open: 'https://omac-core.tail1.ts.net:8443/#token=ab12',
  });
  assert.deepEqual(readCoreAddress('omac-core.tail1.ts.net:8443/settings'), {
    origin: 'https://omac-core.tail1.ts.net:8443', open: 'https://omac-core.tail1.ts.net:8443/',
  });
});

test('an address the app must not open is refused with its reason', () => {
  assert.equal(readCoreAddress('').error, 'empty');
  assert.equal(readCoreAddress('http://omac-core.tail1.ts.net:8443').error, 'insecure');
  assert.equal(readCoreAddress('javascript://alert(1)').error, 'insecure');
  assert.equal(readCoreAddress('https://me@evil.example').error, 'invalid');
  assert.equal(readCoreAddress('localhost').error, 'invalid');
  assert.equal(readCoreAddress('https://exa mple.com').error, 'invalid');
});

test('the saved Core wins, a missing or broken one falls back to the default', () => {
  const storage = (value) => ({ getItem: (key) => (key === STORAGE_KEY ? value : null) });
  assert.equal(savedCore(storage('https://other.tail1.ts.net')), 'https://other.tail1.ts.net');
  assert.equal(savedCore(storage(null)), DEFAULT_CORE);
  assert.equal(savedCore(storage('http://plain.example')), DEFAULT_CORE);
});

test('the native side keeps the page unresized under the keyboard (the cockpit places itself from keyboardWillShow), running under the status bar, and stays in the app on the tailnet', () => {
  const config = JSON.parse(fs.readFileSync(path.join(app, 'capacitor.config.json'), 'utf8'));
  // WKWebView does not shrink the visual viewport as Safari does, and resize native did not move the chat either (seen on
  // an iPhone, 13/12): the web view keeps its size and the cockpit's viewport.ts sits above the height keyboardWillShow gives.
  assert.equal(config.plugins.Keyboard.resize, 'none');
  assert.equal(config.plugins.StatusBar.overlaysWebView, true, 'the cockpit runs under the status bar and paints it');
  assert.equal(config.server.url, undefined, 'the Core address is chosen at run time, not compiled in');
  assert.equal(fs.existsSync(path.join(app, config.webDir, config.server.errorPath)), true);
  // Capacitor matches a pattern component by component, as many on both sides (CAPInstanceConfiguration.doesHost).
  const host = new URL(DEFAULT_CORE).hostname.split('.');
  assert.ok(config.server.allowNavigation.some((pattern) => {
    const parts = pattern.split('.');
    return parts.length === host.length && parts.every((part, index) => part === '*' || part === host[index]);
  }));
});

test('the TestFlight export signs automatically, or by hand with the App Store profile it is given', () => {
  const options = (args, env) => {
    const run = spawnSync('bash', [path.join(app, 'scripts/testflight.sh'), '--export-options', ...args],
      { encoding: 'utf8', env: { PATH: process.env.PATH, OMAC_IOS_TEAM_ID: 'ABCDE12345', ...env } });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  };
  const automatic = options([], {});
  assert.match(automatic, /<key>signingStyle<\/key><string>automatic<\/string>/);
  assert.match(automatic, /<key>destination<\/key><string>upload<\/string>/);
  assert.match(automatic, /<key>teamID<\/key><string>ABCDE12345<\/string>/);
  assert.doesNotMatch(automatic, /provisioningProfiles/);

  const manual = options(['--no-upload'], { OMAC_IOS_PROFILE: 'a612431c-bc9b-485e-94bc-1b7841626ab6' });
  assert.match(manual, /<key>signingStyle<\/key><string>manual<\/string>/);
  assert.match(manual, /<key>destination<\/key><string>export<\/string>/);
  assert.match(manual, /<key>signingCertificate<\/key><string>Apple Distribution<\/string>/);
  assert.match(manual,
    /<key>provisioningProfiles<\/key><dict><key>com\.omasuite\.omac<\/key><string>a612431c-bc9b-485e-94bc-1b7841626ab6<\/string><\/dict>/);

  // The notifications' extension (#1830) is signed by a profile of its own, for its own bundle id.
  const both = options([], { OMAC_IOS_PROFILE: 'a612431c-bc9b-485e-94bc-1b7841626ab6', OMAC_IOS_PROFILE_NOTIFICATIONS: '0b5c7a4e-1d2f-4e3a-9b8c-7d6e5f4a3b2c' });
  assert.match(both, /<dict><key>com\.omasuite\.omac<\/key><string>a612431c-bc9b-485e-94bc-1b7841626ab6<\/string><key>com\.omasuite\.omac\.notifications<\/key><string>0b5c7a4e-1d2f-4e3a-9b8c-7d6e5f4a3b2c<\/string><\/dict>/);

  // The live activities' extension (#1834) too.
  const all = options([], { OMAC_IOS_PROFILE: 'a612431c-bc9b-485e-94bc-1b7841626ab6', OMAC_IOS_PROFILE_NOTIFICATIONS: '0b5c7a4e-1d2f-4e3a-9b8c-7d6e5f4a3b2c', OMAC_IOS_PROFILE_WIDGETS: '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a' });
  assert.match(all, /<key>com\.omasuite\.omac\.widgets<\/key><string>9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a<\/string><\/dict>/);

  // The Share menu's extension (#1882) too.
  const share = options([], { OMAC_IOS_PROFILE: 'a612431c-bc9b-485e-94bc-1b7841626ab6', OMAC_IOS_PROFILE_NOTIFICATIONS: '0b5c7a4e-1d2f-4e3a-9b8c-7d6e5f4a3b2c', OMAC_IOS_PROFILE_WIDGETS: '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a', OMAC_IOS_PROFILE_SHARE: '5e4d3c2b-1a09-4f8e-8d7c-6b5a49382716' });
  assert.match(share, /<key>com\.omasuite\.omac\.share<\/key><string>5e4d3c2b-1a09-4f8e-8d7c-6b5a49382716<\/string><\/dict>/);
});

// The notifications (#1830): the push entitlement the App ID's capability matches, the extension that draws the
// buttons embedded in the app, and the app's own code in its target.
test('the app asks for push, and embeds the extension that draws the notifications\' buttons', () => {
  const entitlements = fs.readFileSync(path.join(app, 'ios/App/App/App.entitlements'), 'utf8');
  assert.match(entitlements, /<key>aps-environment<\/key>\s*<string>development<\/string>/);
  const project = fs.readFileSync(path.join(app, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
  assert.equal(project.match(/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/g)?.length, 2);
  assert.match(project, /productType = "com\.apple\.product-type\.app-extension";/);
  assert.equal(project.match(/PRODUCT_BUNDLE_IDENTIFIER = com\.omasuite\.omac\.notifications;/g)?.length, 2);
  assert.match(project, /NotificationService\.appex in Embed Foundation Extensions/);
  assert.match(project, /OmacPush\.swift in Sources/);
  assert.equal((project.match(/\{/g) ?? []).length, (project.match(/\}/g) ?? []).length);
  for (const id of new Set(project.match(/\b[0-9A-F]{24}\b/g))) assert.ok(project.includes(`${id} /*`) || project.includes(`${id};`), id);
  const extension = fs.readFileSync(path.join(app, 'ios/App/NotificationService/Info.plist'), 'utf8');
  assert.match(extension, /<string>com\.apple\.usernotifications\.service<\/string>/);
  assert.match(extension, /<string>\$\(PRODUCT_MODULE_NAME\)\.NotificationService<\/string>/);
});

// A button answered from a notification: URLSession calls back on its own queue, and iOS aborts the app when the
// notification's completion handler (UIKit's snapshot update) runs there (crash of 14/12/2026, NSURLSession-delegate).
test('a notification\'s button ends on the main thread, not on the network\'s queue', () => {
  const push = fs.readFileSync(path.join(app, 'ios/App/App/OmacPush.swift'), 'utf8');
  assert.match(push, /send\(request, text: text\) \{ ok in\s*DispatchQueue\.main\.async \{/);
});

// The live activities (#1834): the Widgets extension that draws them, embedded in the app, the attributes the Core
// starts them with compiled in both, the app declaring them, and the scheme a tap opens the card by.
test('the app embeds the widgets extension that draws the agents\' live activities', () => {
  const project = fs.readFileSync(path.join(app, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
  assert.equal(project.match(/PRODUCT_BUNDLE_IDENTIFIER = com\.omasuite\.omac\.widgets;/g)?.length, 2);
  assert.match(project, /Widgets\.appex in Embed Foundation Extensions \*\/,/);
  assert.equal(project.match(/\/\* AgentAttributes\.swift in Sources \*\/ = \{/g)?.length, 2, 'the attributes in the app and in the extension');
  assert.match(project, /OmacLive\.swift in Sources/);
  assert.match(project, /"-weak_framework",\s*ActivityKit,/, 'the app still opens on iOS 16.0, without ActivityKit');
  assert.equal((project.match(/\{/g) ?? []).length, (project.match(/\}/g) ?? []).length);
  for (const id of new Set(project.match(/\b[0-9A-F]{24}\b/g))) assert.ok(project.includes(`${id} /*`) || project.includes(`${id};`), id);
  const extension = fs.readFileSync(path.join(app, 'ios/App/Widgets/Info.plist'), 'utf8');
  assert.match(extension, /<string>com\.apple\.widgetkit-extension<\/string>/);
  const plist = fs.readFileSync(path.join(app, 'ios/App/App/Info.plist'), 'utf8');
  assert.match(plist, /<key>NSSupportsLiveActivities<\/key>\s*<true\/>/);
  assert.match(plist, /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>omac<\/string>/);
  // The JSON the Core sends (apnsLive.ts liveBody) decodes into these names.
  const attributes = fs.readFileSync(path.join(app, 'ios/App/Shared/AgentAttributes.swift'), 'utf8');
  for (const field of ['state: String', 'word: String', 'line: String', 'since: Double', 'agent: String', 'project: String', 'title: String', 'card: String', 'started: Double?']) {
    assert.ok(attributes.includes(`var ${field}`), field);
  }
  // The start an activity comes from (#1990): sent by the Core, given back with the token under the name its route reads.
  const core = fs.readFileSync(path.join(app, '../../packages/cockpit/core/apnsLive.ts'), 'utf8');
  assert.match(core, /attributes: \{[^}]*\bstarted: now\b/);
  assert.match(fs.readFileSync(path.join(app, 'ios/App/App/OmacLive.swift'), 'utf8'), /body\["started"\] = started/);
});

// The Share menu and Siri (#1882): the share extension embedded in the app, the one way to the Core compiled in both,
// the keychain item the app already kept read by both without a migration, the Siri phrases in French and English.
test('the app embeds the share extension, and both read the Core\'s address and token from one keychain group', () => {
  const project = fs.readFileSync(path.join(app, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
  assert.equal(project.match(/PRODUCT_BUNDLE_IDENTIFIER = com\.omasuite\.omac\.share;/g)?.length, 2);
  assert.equal(project.match(/CODE_SIGN_ENTITLEMENTS = ShareExtension\/ShareExtension\.entitlements;/g)?.length, 2);
  assert.match(project, /ShareExtension\.appex in Embed Foundation Extensions \*\/,/);
  assert.equal(project.match(/\/\* OmacCore\.swift in Sources \*\/ = \{/g)?.length, 2, 'the one way to the Core in the app and in the extension');
  for (const file of ['ShareViewController', 'ShareModel', 'ShareSheet', 'SharedItems', 'SendToCompanion']) assert.match(project, new RegExp(`${file}\\.swift in Sources`), file);
  assert.match(project, /knownRegions = \(\s*en,\s*fr,/);
  assert.equal((project.match(/\{/g) ?? []).length, (project.match(/\}/g) ?? []).length);
  for (const id of new Set(project.match(/\b[0-9A-F]{24}\b/g))) assert.ok(project.includes(`${id} /*`) || project.includes(`${id};`), id);

  const extension = fs.readFileSync(path.join(app, 'ios/App/ShareExtension/Info.plist'), 'utf8');
  assert.match(extension, /<string>com\.apple\.share-services<\/string>/);
  assert.match(extension, /<string>\$\(PRODUCT_MODULE_NAME\)\.ShareViewController<\/string>/);

  // The app's own default group is where its item has been since #1830: shared as it is, no new sign-in.
  const groups = (file) => {
    const text = fs.readFileSync(path.join(app, 'ios/App', file), 'utf8');
    return {
      keychain: text.match(/<key>keychain-access-groups<\/key>\s*<array>\s*<string>([^<]+)<\/string>/)?.[1],
      app: text.match(/<key>com\.apple\.security\.application-groups<\/key>\s*<array>\s*<string>([^<]+)<\/string>/)?.[1],
    };
  };
  assert.deepEqual(groups('App/App.entitlements'), { keychain: '$(AppIdentifierPrefix)com.omasuite.omac', app: 'group.com.omasuite.omac' });
  assert.deepEqual(groups('ShareExtension/ShareExtension.entitlements'), groups('App/App.entitlements'));
  const core = fs.readFileSync(path.join(app, 'ios/App/Shared/OmacCore.swift'), 'utf8');
  assert.match(core, /keychainService = "com\.omasuite\.omac\.push"/, 'the item the app kept before');
  assert.match(core, /appGroup = "group\.com\.omasuite\.omac"/);
  assert.doesNotMatch(core, /kSecAttrAccessGroup/, 'the default group, the same in both');
});

test('turning the notifications off keeps the Core\'s address and token, which the Share menu and Siri use', () => {
  const push = fs.readFileSync(path.join(app, 'ios/App/App/OmacPush.swift'), 'utf8');
  const disable = push.slice(push.indexOf('case "disable":'), push.indexOf('case "badge":'));
  assert.ok(disable.length > 0);
  assert.doesNotMatch(disable, /forget\(\)/);
  assert.match(push, /func call\(_ path[^{]*\{\s*OmacCore\.call\(/, 'one way to the Core');
});

test('Siri\'s phrases say the app\'s name, in English and in French', () => {
  const intent = fs.readFileSync(path.join(app, 'ios/App/App/SendToCompanion.swift'), 'utf8');
  const english = [...intent.matchAll(/^\s*"([^"]*\\\(\.applicationName\)[^"]*)",$/gm)].map((match) => match[1]);
  assert.ok(english.length >= 3, english.join(' | '));
  assert.match(intent, /static var openAppWhenRun = false/);
  // Bare literals: Xcode refuses « "…" as String? » here (expect a compile-time constant literal).
  assert.match(intent, /shortTitle: "[^"]+",\s*systemImageName: "[^"]+"\s*\)/);
  const strings = fs.readFileSync(path.join(app, 'ios/App/App/fr.lproj/AppShortcuts.strings'), 'utf8');
  const french = Object.fromEntries([...strings.matchAll(/^"(.+)" = "(.+)";$/gm)].map((match) => [match[1], match[2]]));
  for (const phrase of english) {
    const key = phrase.replace('\\(.applicationName)', '${applicationName}').replace('\\(\\.$project)', '${project}');
    assert.ok(french[key], `no French for « ${key} »`);
    assert.match(french[key], /\$\{applicationName\}/);
  }
});

test('the app tells App Store Connect it uses no encryption of its own, so no compliance question per build', () => {
  const plist = fs.readFileSync(path.join(app, 'ios/App/App/Info.plist'), 'utf8');
  assert.match(plist, /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
});

test('the TestFlight script stops at once, and says why, off macOS', { skip: os.platform() === 'darwin' }, () => {
  const run = spawnSync('bash', [path.join(app, 'scripts/testflight.sh')], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /needs macOS and Xcode/);
});

test('Listen keeps reading with the screen locked: background audio and a playback session (#1889)', () => {
  const plist = fs.readFileSync(path.join(app, 'ios/App/App/Info.plist'), 'utf8');
  assert.match(plist, /<key>UIBackgroundModes<\/key>\s*<array>\s*<string>audio<\/string>\s*<\/array>/);
  const delegate = fs.readFileSync(path.join(app, 'ios/App/App/AppDelegate.swift'), 'utf8');
  assert.match(delegate, /setCategory\(\.playback, mode: \.spokenAudio/);
});
