/**
 * Holds a Coach window open for a moment while the shell writes edits that are not on disk yet
 * (the task tracker saves shortly after each change). The renderer reports whether it has pending
 * writes; on close, main asks it to flush and closes as soon as it reports done, or after a
 * timeout so a stuck renderer can never keep the window open.
 */
export interface CloseGuardOptions {
  requestFlush: () => void;
  close: () => void;
  timeoutMs?: number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class CloseGuard {
  private pending = false;
  private waiting = false;
  private allowNext = false;
  private timer: unknown = null;
  private readonly options: Required<CloseGuardOptions>;

  constructor(options: CloseGuardOptions) {
    this.options = {
      timeoutMs: 4000,
      setTimer: (callback, ms) => setTimeout(callback, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      ...options,
    };
  }

  /** Call from the window's `close` event. Returns true when the close must be prevented. */
  shouldPreventClose(): boolean {
    if (this.allowNext) {
      this.allowNext = false;
      return false;
    }
    if (!this.pending) return false;
    if (!this.waiting) {
      this.waiting = true;
      this.timer = this.options.setTimer(() => this.finish(), this.options.timeoutMs);
      this.options.requestFlush();
    }
    return true;
  }

  setPending(pending: boolean): void {
    this.pending = pending;
    if (!pending && this.waiting) this.finish();
  }

  private finish(): void {
    if (!this.waiting) return;
    this.waiting = false;
    if (this.timer !== null) this.options.clearTimer(this.timer);
    this.timer = null;
    this.allowNext = true;
    this.options.close();
  }
}
