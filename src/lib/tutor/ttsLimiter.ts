export function createLimiter(max: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function acquire(): Promise<() => void> {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active--;
      waiting.shift()?.();
    };
  };
}
