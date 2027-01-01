type Attempt<T> = (signal: AbortSignal) => Promise<T>;

/**
 * Runs equivalent attempts until one succeeds: the next one starts after `staggerMs` of silence, or
 * at once when a running one fails. The first success wins and the others are aborted, so a hung
 * source costs `staggerMs` instead of its whole timeout. Rejects with an AggregateError whose
 * `errors` follow the order of `attempts`.
 */
export function hedge<T>(attempts: ReadonlyArray<Attempt<T>>, staggerMs: number, discard: (late: T) => void = () => {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const controllers: AbortController[] = [];
    const errors: unknown[] = [];
    let running = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const startNext = (): void => {
      clearTimeout(timer);
      const index = controllers.length;
      const attempt = attempts[index];
      if (settled || !attempt) return;
      const controller = new AbortController();
      controllers.push(controller);
      running += 1;
      if (index + 1 < attempts.length) timer = setTimeout(startNext, staggerMs);

      attempt(controller.signal).then(
        (value) => {
          if (settled) return discard(value);
          settled = true;
          clearTimeout(timer);
          for (const other of controllers) if (other !== controller) other.abort();
          resolve(value);
        },
        (err: unknown) => {
          running -= 1;
          errors[index] = err;
          if (settled) return;
          if (controllers.length < attempts.length) return startNext();
          if (running === 0) {
            settled = true;
            reject(new AggregateError(errors, 'All attempts failed'));
          }
        },
      );
    };

    if (attempts.length === 0) reject(new AggregateError([], 'No attempts'));
    else startNext();
  });
}
