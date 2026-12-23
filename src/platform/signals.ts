// One `abort` listener per signal, however many calls share it (backlog CX-04). A call without a
// signal never comes here.
export interface Abortable {
  aborted(): void;
}

interface Watch {
  readonly set: Set<Abortable>;
  readonly listener: () => void;
}

const watches = new WeakMap<AbortSignal, Watch>();

/** The caller checks `signal.aborted` first. */
export function watch(signal: AbortSignal, who: Abortable): void {
  let w = watches.get(signal);
  if (w === undefined) {
    const set = new Set<Abortable>();
    const listener = (): void => {
      watches.delete(signal);
      for (const each of [...set]) each.aborted();
      set.clear();
    };
    watches.set(signal, (w = { set, listener }));
    signal.addEventListener("abort", listener, { once: true });
  }
  w.set.add(who);
}

export function unwatch(signal: AbortSignal, who: Abortable): void {
  const w = watches.get(signal);
  if (w === undefined) return;
  w.set.delete(who);
  if (w.set.size === 0) {
    watches.delete(signal);
    signal.removeEventListener("abort", w.listener);
  }
}
