import { readlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { conflictingCoachBuild } from "./profile-startup";

vi.mock("node:fs", () => ({ readlinkSync: vi.fn() }));
const mockReadlink = vi.mocked(readlinkSync);
afterEach(() => {
  vi.restoreAllMocks();
  mockReadlink.mockReset();
});

describe.skipIf(process.platform !== "linux")("Coach profile startup ownership", () => {
  it("blocks a live differently named executable before Chromium touches its lock", () => {
    vi.spyOn(process, "kill").mockReturnValue(true);
    mockReadlink
      .mockReturnValueOnce(`${os.hostname()}-12345`)
      .mockReturnValueOnce("/another/CoachBuild");
    expect(conflictingCoachBuild("/profile")).toBe(true);
  });

  it("allows normal same-build second-instance forwarding across install directories", () => {
    vi.spyOn(process, "kill").mockReturnValue(true);
    mockReadlink
      .mockReturnValueOnce(`${os.hostname()}-12345`)
      .mockReturnValueOnce(`/old/version/${path.basename(process.execPath)}`);
    expect(conflictingCoachBuild("/profile")).toBe(false);
  });

  it("allows a clean start and a stale PID without deleting anything", () => {
    mockReadlink.mockImplementationOnce(() => {
      throw Object.assign(new Error("missing"), { code: "ENOENT" });
    });
    expect(conflictingCoachBuild("/profile")).toBe(false);
    mockReadlink.mockReturnValueOnce(`${os.hostname()}-12345`);
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("gone"), { code: "ESRCH" });
    });
    expect(conflictingCoachBuild("/profile")).toBe(false);
  });

  it("preserves a profile if its owner cannot be inspected", () => {
    mockReadlink.mockReturnValueOnce(`${os.hostname()}-12345`);
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("denied"), { code: "EPERM" });
    });
    expect(conflictingCoachBuild("/profile")).toBe(true);
  });
});
