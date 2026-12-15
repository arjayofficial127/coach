import { describe, expect, it } from "vitest";
import { CloseGuard } from "./close-guard";

function harness() {
  const calls: string[] = [];
  let timer: (() => void) | null = null;
  const guard = new CloseGuard({
    requestFlush: () => calls.push("flush"),
    close: () => calls.push("close"),
    setTimer: (callback) => {
      timer = callback;
      return 1;
    },
    clearTimer: () => {
      timer = null;
    },
  });
  return { guard, calls, fireTimer: () => timer?.() };
}

describe("close guard", () => {
  it("closes at once when nothing is pending", () => {
    const { guard, calls } = harness();
    expect(guard.shouldPreventClose()).toBe(false);
    expect(calls).toEqual([]);
  });

  it("waits for pending task edits to be written, then closes", () => {
    const { guard, calls } = harness();
    guard.setPending(true);
    expect(guard.shouldPreventClose()).toBe(true);
    expect(guard.shouldPreventClose()).toBe(true);
    expect(calls).toEqual(["flush"]);
    guard.setPending(false);
    expect(calls).toEqual(["flush", "close"]);
    // The close that follows the flush goes through.
    expect(guard.shouldPreventClose()).toBe(false);
  });

  it("never keeps the window open when the shell does not answer", () => {
    const { guard, calls, fireTimer } = harness();
    guard.setPending(true);
    expect(guard.shouldPreventClose()).toBe(true);
    fireTimer();
    expect(calls).toEqual(["flush", "close"]);
    expect(guard.shouldPreventClose()).toBe(false);
  });
});
