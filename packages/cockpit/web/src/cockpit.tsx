import { StrictMode, useSyncExternalStore } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { boot } from './api.ts';
import { queryClient } from './query.ts';
import { createCockpitRouter } from './router.tsx';
import { language, loadCatalog, onCatalog } from './i18n.ts';
import { followLook } from './look.ts';
import { followViewport } from './viewport.ts';
import { followAppTaps } from './nativePush.ts';
import { reloadOnStaleChunk } from './staleChunks.ts';
import './SecretProposal.tsx';
import './SkillProposal.tsx';
import './LessonsProposal.tsx';

// Another language (OMAC_LANG changed in the settings) draws the whole cockpit again in it, the
// memoized cards included (#616); what it shows lives in the stores, not lost.
function Localized() {
  const lang = useSyncExternalStore(onCatalog, language);
  return <App key={lang} />;
}

const router = createCockpitRouter(Localized);

// The cockpit started on the page, once the product registered its views (extend.tsx): the product's main.tsx calls it.
export async function startCockpit() {
  reloadOnStaleChunk();
  followLook();
  followViewport();
  followAppTaps();
  await loadCatalog();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </ErrorBoundary>
    </StrictMode>,
  );
  if (import.meta.env.DEV) {
    void navigator.serviceWorker?.getRegistrations().then((all) => all.forEach((one) => void one.unregister()));
  } else if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  await boot();
}

