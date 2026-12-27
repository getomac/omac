import { StrictMode, useEffect, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { PRODUCT_DEMOS, type ProductDemo } from '../extend.tsx';
import { loadCatalog } from '../i18n.ts';
import { followLook } from '../look.ts';
import { Toast } from '../Toast.tsx';
import { queryClient } from '../query.ts';
import { followViewport } from '../viewport.ts';
import { DesignSystemBody } from './DesignSystem.tsx';
import { DATA_PARAM, type DemoData, demoData } from './worstCase.ts';

// /demo (#1556): the design system alone, opened without a token (a worktree's preview on a worker has its own). It asks
// the server for no /api route and opens no stream: a demo that would is refused here and left out of the page.
export class OfflineDemo extends Error {}

const refusedPath = (input: RequestInfo | URL) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return new URL(raw, location.href).pathname.startsWith('/api/');
};

export function keepOffline(scope: typeof globalThis = globalThis) {
  const fetched = scope.fetch.bind(scope);
  scope.fetch = (input, init) => (refusedPath(input) ? Promise.reject(new OfflineDemo('/demo asks no /api route')) : fetched(input, init));
  const refuse = (name: string) => class {
    constructor() {
      throw new OfflineDemo(`/demo opens no ${name}`);
    }
  };
  Object.assign(scope, { EventSource: refuse('EventSource'), WebSocket: refuse('WebSocket') });
}

export const shownDemo = (hash: string) => decodeURIComponent(hash.replace(/^#/, ''));

function DemoPage() {
  const [only, setOnly] = useState(() => shownDemo(location.hash));
  useEffect(() => {
    const follow = () => setOnly(shownDemo(location.hash));
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  return (
    <div className="ds-page">
      <DesignSystemBody only={only} standalone />
      <DataSwitch />
      <Toast />
    </div>
  );
}

// Demo data / Worst case: the page's chrome, not a component under test. The choice lives in the URL, so a reload keeps
// it; the demos read it where their sample data is made (worstCase.ts).
const DATA_CHOICES: { value: DemoData; label: string }[] = [{ value: 'demo', label: 'Demo data' }, { value: 'worst', label: 'Worst case' }];

function DataSwitch() {
  const current = demoData();
  const hrefOf = (value: DemoData) => {
    const url = new URL(location.href);
    if (value === 'worst') url.searchParams.set(DATA_PARAM, value);
    else url.searchParams.delete(DATA_PARAM);
    return url.pathname + url.search + url.hash;
  };
  return (
    <nav className="ds-data" aria-label="Sample data">
      {DATA_CHOICES.map((choice) => (
        <a key={choice.value} href={hrefOf(choice.value)} aria-current={choice.value === current ? 'true' : undefined}>{choice.label}</a>
      ))}
    </nav>
  );
}

export async function startDemoPage(productDemos: () => Promise<Record<string, ProductDemo[]>>) {
  keepOffline();
  followLook();
  followViewport();
  const [demos] = await Promise.all([productDemos(), loadCatalog()]);
  Object.assign(PRODUCT_DEMOS, demos);
  document.getElementById('splash')?.classList.add('gone');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <DemoPage />
      </QueryClientProvider>
    </StrictMode>,
  );
}
