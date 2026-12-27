import { type ToastAction, toasts } from './api.ts';
import { Button } from './Button.tsx';
import { useSelector } from './store.ts';

// The page's one message (toast, api.ts), over everything, with its action or two.
export function Toast() {
  const { text, bad, action, also } = useSelector(toasts, (state) => state);
  const button = ({ label, run }: ToastAction, tone: 'primary' | 'ghost') => (
    <Button
      key={label}
      tone={tone}
      onClick={() => {
        toasts.set({ text: '', action: null, also: null });
        run();
      }}
    >
      {label}
    </Button>
  );
  // Said by a line that is always there: a screen reader misses one that comes with its words.
  return (
    <>
      <div id="toast" className={bad ? 'bad' : ''} hidden={!text}>
        {text}
        {also ? button(also, 'ghost') : null}
        {action ? button(action, 'primary') : null}
      </div>
      <div className="toast-said" role="status">{text}</div>
    </>
  );
}
