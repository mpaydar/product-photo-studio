/**
 * For tests only: runs one hook without a page, as React would (state, refs, effects with their cleanups). Use with
 * vi.mock("react", async (actual) => ({ ...(await actual<object>()), ...(await import("./hookRunner.testutil")).hooks })).
 */
type Cell = { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void };
let cells: Cell[] = [];
let at = 0;
let after: (() => void)[] = [];
let changed = () => {};

const cell = (first: () => Cell) => (cells[at] ??= first(), cells[at++]);
const same = (a?: readonly unknown[], b?: readonly unknown[]) => Boolean(a && b && a.every((x, i) => Object.is(x, b[i])));
const effect = (run: () => void | (() => void), deps?: readonly unknown[]) => {
  const c = cell(() => ({}));
  if (same(c.deps, deps)) return;
  c.deps = deps;
  after.push(() => {
    c.cleanup?.();
    c.cleanup = run() || undefined;
  });
};
const memo = <T,>(make: () => T, deps?: readonly unknown[]) => {
  const c = cell(() => ({}));
  if (!same(c.deps, deps)) Object.assign(c, { deps, value: make() });
  return c.value as T;
};

export const hooks = {
  useState: (first: unknown) => {
    const c = cell(() => ({ value: typeof first === "function" ? first() : first }));
    return [c.value, (next: unknown) => {
      const value = typeof next === "function" ? next(c.value) : next;
      if (Object.is(value, c.value)) return;
      c.value = value;
      changed();
    }];
  },
  useRef: (first: unknown) => cell(() => ({ value: { current: first } })).value,
  useEffect: effect,
  useLayoutEffect: effect,
  useMemo: memo,
  useCallback: <T,>(f: T, deps?: readonly unknown[]) => memo(() => f, deps),
};

/** `now` is what the hook last gave. `leave` ends it, as leaving the page does. */
export function runHook<T>(hook: () => T): { readonly now: T; again: () => void; leave: () => void } {
  cells = [];
  let now!: T;
  let gone = false;
  let busy = false;
  let dirty = false;
  const render = () => {
    if (gone) return;
    dirty = true;
    if (busy) return;
    busy = true;
    while (dirty) {
      dirty = false;
      at = 0;
      after = [];
      now = hook();
      after.forEach((f) => f());
    }
    busy = false;
  };
  changed = render;
  render();
  return {
    get now() {
      return now;
    },
    again: render,
    leave: () => {
      gone = true;
      cells.forEach((c) => c.cleanup?.());
    },
  };
}
