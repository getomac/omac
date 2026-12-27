// The agent's waving dots alone: something runs, inside a pill or a button that says what.
export function WorkDots() {
  return (
    <span className="work-dots" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

// The cockpit's one loader: the agent's waving dots, then what is being waited for.
export function Loader({ label }: { label: string }) {
  return (
    <span className="loader" role="status">
      <WorkDots />
      {label}
    </span>
  );
}
