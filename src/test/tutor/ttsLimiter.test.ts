import { describe, expect, it } from "vitest";
import { createLimiter } from "@/lib/tutor/ttsLimiter";

describe("createLimiter", () => {
  it("never allows more than the configured number of concurrent tasks", async () => {
    const acquire = createLimiter(3);
    let active = 0;
    let maximum = 0;
    let releaseTasks: (() => void)[] = [];

    const tasks = Array.from({ length: 8 }, async () => {
      const release = await acquire();
      active++;
      maximum = Math.max(maximum, active);
      await new Promise<void>((resolve) => { releaseTasks.push(resolve); });
      active--;
      release();
    });

    await Promise.resolve();
    expect(active).toBe(3);
    while (releaseTasks.length) {
      const current = releaseTasks;
      releaseTasks = [];
      current.forEach((release) => release());
      await Promise.resolve();
    }
    await Promise.all(tasks);

    expect(maximum).toBe(3);
    expect(active).toBe(0);
  });
});
