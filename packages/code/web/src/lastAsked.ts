// Requests made one after the other where only the last one counts (a file opened, then another before the first came
// back): each `ask` gives a ticket, and only the newest ticket is still `current` when its answer arrives.
export function lastAsked() {
  let newest = 0;
  return {
    ask: () => ++newest,
    current: (ticket: number) => ticket === newest,
  };
}
