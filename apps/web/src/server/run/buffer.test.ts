import { expect, it, vi } from "vitest";
import { decouple } from "./buffer";
import { collect, from } from "./testing";

it("delivers every item in order", async () => {
  const { iterable } = decouple(from([1, 2, 3]), { maxBuffered: 10 });
  expect(await collect(iterable)).toEqual([1, 2, 3]);
});

it("drains the source even when nobody reads", async () => {
  const seen: number[] = [];
  async function* src() {
    for (const n of [1, 2, 3]) {
      seen.push(n);
      yield n;
    }
  }
  const { done } = decouple(src(), { maxBuffered: 10 });
  await done;
  expect(seen).toEqual([1, 2, 3]);
});

it("ends the reader with an error past the bound but still drains the source", async () => {
  const { iterable, done } = decouple(from([1, 2, 3, 4]), { maxBuffered: 2 });
  await done;
  await expect(collect(iterable)).rejects.toThrow(/overflow/);
});

it("calls onReturn once on early return and keeps pumping", async () => {
  const onReturn = vi.fn();
  const { iterable, done } = decouple(from([1, 2, 3]), { maxBuffered: 10, onReturn });
  const it2 = iterable[Symbol.asyncIterator]();
  await it2.next();
  await it2.return?.();
  await it2.return?.();
  await done;
  expect(onReturn).toHaveBeenCalledTimes(1);
});

it("treats a failing source as a reader error", async () => {
  async function* bad() {
    yield 1;
    throw new Error("boom");
  }
  const { iterable } = decouple(bad(), { maxBuffered: 10 });
  await expect(collect(iterable)).rejects.toThrow(/overflow/);
});
