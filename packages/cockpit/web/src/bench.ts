import { flushSync } from 'react-dom';
import { domains } from './data.ts';
import { createStore } from './store.ts';

export const bench = createStore({ list: 0, detail: 0 });

const rebuild = (part: 'list' | 'detail') => flushSync(() => bench.set({ [part]: bench.get()[part] + 1 }));

function changeOneRow() {
  const [first, ...rest] = domains.get().tasks;
  if (first) flushSync(() => domains.set({ tasks: [{ ...first, since: String(Number(first.since || 0) + 1) }, ...rest] }));
}

(window as unknown as { omacBench: object }).omacBench = {
  list: () => rebuild('list'),
  detail: () => rebuild('detail'),
  update: changeOneRow,
};
