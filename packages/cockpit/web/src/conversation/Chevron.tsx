// A disclosure's chevron: pointing right folded, down open, turning between the two. Drawn here so the conversation imports
// nothing outside its folder (core/conversation/isolation.test.ts); icons.tsx hands it to the rest of the cockpit.
export function Chevron({ open, className = '' }: { open: boolean; className?: string }) {
  return (
    <svg
      className={`icon chev${open ? ' open' : ''}${className ? ` ${className}` : ''}`}
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m7 10 5 5 5-5" />
    </svg>
  );
}
