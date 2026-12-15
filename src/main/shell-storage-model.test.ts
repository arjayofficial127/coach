import { describe, expect, it } from "vitest";
import { isShellStorageKey, planShellMigration, shellStorageSnapshot } from "./shell-storage-model";

const profile = "19af8bfe-5387-47b2-a8f7-a4422aba88ec";
const workspace = `lattice.workspace.v1.profile.${profile}`;
const source = {
  [workspace]: JSON.stringify({ version: 3, desktops: [{ id: "research", name: "J" }] }),
  [`lattice.session.v1.profile.${profile}`]: '{"version":1,"tabs":[]}',
  "lattice.navigation-mode.v1": "compact",
};

describe("development to installed Coach settings", () => {
  it("recovers desktop names, session assignments, and navigation into an empty install", () => {
    expect(planShellMigration(source, {})).toEqual(source);
  });

  it("never replaces an installed workspace, even one with default desk names", () => {
    expect(planShellMigration(source, { [workspace]: "saved current workspace" })).toEqual({});
    expect(
      planShellMigration(source, { "lattice.workspace.v1": "legacy installed layout" }),
    ).toEqual({});
  });

  it("preserves individual settings already present in a new destination", () => {
    const result = planShellMigration(source, { "lattice.navigation-mode.v1": "expanded" });
    expect(result[workspace]).toBe(source[workspace]);
    expect(result["lattice.navigation-mode.v1"]).toBeUndefined();
  });

  it("copies only known shell keys with valid optional profile IDs", () => {
    expect(isShellStorageKey(workspace)).toBe(true);
    expect(isShellStorageKey("lattice.workspace.v1.profile.other")).toBe(false);
    expect(shellStorageSnapshot({ ...source, token: "private", "coach.unknown": "value" })).toEqual(
      source,
    );
    expect(shellStorageSnapshot(null)).toEqual({});
    expect(shellStorageSnapshot([source])).toEqual({});
  });

  it("requires a source workspace and bounds the recovery payload", () => {
    expect(planShellMigration({ "lattice.navigation-mode.v1": "compact" }, {})).toEqual({});
    expect(() => shellStorageSnapshot({ [workspace]: "x".repeat(8 * 1024 * 1024) })).toThrow(
      /limit/,
    );
  });
});
