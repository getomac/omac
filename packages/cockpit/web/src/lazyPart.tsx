// A part of the cockpit seldom opened (a settings section, the Journal, the Mailbox), loaded the first time it shows
// (#1848): the main bundle does not carry it. A loader stands in while it comes.
import { type ComponentType, type ReactNode, Suspense, lazy } from 'react';
import { t } from './i18n.ts';
import { Loader } from './Loader.tsx';

export function lazyPart<P extends object>(load: () => Promise<ComponentType<P>>): (props: P) => ReactNode {
  const Part = lazy(() => load().then((component) => ({ default: component })));
  return (props: P) => (
    <Suspense fallback={<Loader label={t('loader.options')} />}>
      <Part {...props} />
    </Suspense>
  );
}
