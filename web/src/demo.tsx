// omac — the entry of /demo (#1556): the design system alone, the code brick's demos among the cockpit's, opened
// without a token and asking the server for nothing but its files (packages/cockpit/web/src/ds/demoPage.tsx).
import { startDemoPage } from '@omac/cockpit/web/ds/demoPage.tsx';

void startDemoPage(() => import('@omac/code/web/omacDemos.ts'));
