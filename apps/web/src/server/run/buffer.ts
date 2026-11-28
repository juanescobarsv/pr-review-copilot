/**
 * Decouples a producer from a slow or absent consumer: the source is pumped right away into a
 * bounded buffer, and the returned iterable reads from it. A stalled or disconnected reader never
 * stalls the run. Past `maxBuffered` unread items the overflow is dropped and the reader ends with
 * a fixed error (the run itself keeps going so it is still persisted). Returning the iterable early
 * (client cancel) calls `onReturn` once and discards the buffer; the pump keeps draining.
 * Items must not be `undefined`.
 */
export function decouple<T>(
  source: AsyncIterable<T>,
  options: { maxBuffered: number; onReturn?: () => void },
): { iterable: AsyncIterable<T>; done: Promise<void> } {
  const queue: T[] = [];
  let ended = false;
  let overflowed = false;
  let released = false;
  let wake: (() => void) | undefined;
  const notify = () => {
    const w = wake;
    wake = undefined;
    w?.();
  };

  const done = (async () => {
    try {
      for await (const item of source) {
        if (released) continue;
        if (queue.length >= options.maxBuffered) overflowed = true;
        else queue.push(item);
        notify();
      }
    } catch {
      overflowed = true;
    } finally {
      ended = true;
      notify();
    }
  })();

  const iterable: AsyncIterable<T> = {
    [Symbol.asyncIterator]() {
      return {
        async next(): Promise<IteratorResult<T>> {
          for (;;) {
            const item = queue.shift();
            if (item !== undefined) return { done: false, value: item };
            if (overflowed) throw new Error("Run stream buffer overflow");
            if (ended) return { done: true, value: undefined };
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }
        },
        async return(): Promise<IteratorResult<T>> {
          if (!released) {
            released = true;
            queue.length = 0;
            options.onReturn?.();
          }
          return { done: true, value: undefined };
        },
      };
    },
  };
  return { iterable, done };
}
