import './Skeleton.css';

// A view that loads (#1576): grey lines at the height of the real rows, so nothing jumps when they come; LABEL says what is
// awaited to a screen reader. A wait inside a box (a file, a diff, a job) keeps <Loader>.
export function Skeleton({ label, rows = 6, height = 'row-comfy' }: { label: string; rows?: number; height?: 'row' | 'row-comfy' }) {
  return (
    <div className={`skeleton ${height}`} role="status" aria-label={label} aria-busy="true">
      {Array.from({ length: rows }, (_, at) => <span key={at} className="skeleton-row"><i style={{ width: `${88 - ((at * 23) % 40)}%` }} /></span>)}
    </div>
  );
}

// A conversation that loads (a task's, a companion's): its shape in grey, your bubbles on the right, the agent's
// paragraphs on the left, in the chat's column, rather than a spinner.
const CHAT_SHAPE: ('you' | number)[] = ['you', 3, 'you', 4, 2];
export function ChatSkeleton({ label }: { label: string }) {
  return (
    <div className="chat-skeleton" role="status" aria-label={label} aria-busy="true">
      {CHAT_SHAPE.map((part, at) => (part === 'you'
        ? <span key={at} className="chat-skeleton-you" style={{ width: `${at ? 34 : 52}%` }} />
        : (
          <span key={at} className="chat-skeleton-agent">
            {Array.from({ length: part }, (_, line) => <i key={line} style={{ width: line === part - 1 ? '48%' : `${96 - ((line * 17) % 20)}%` }} />)}
          </span>
        )))}
    </div>
  );
}
