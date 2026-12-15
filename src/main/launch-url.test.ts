import { describe, expect, it } from "vitest";
import {
  forwardedLaunchToday,
  forwardedLaunchUrl,
  LaunchUrlInbox,
  launchTodayFromArguments,
  launchUrlFromArguments,
  validatedLaunchUrl,
} from "./launch-url";

const notes = "https://www.airunote.com/orgs/example/airunote/book/example";

describe("explicit shortcut destinations", () => {
  it("validates the second-instance payload independently of reordered OS arguments", () => {
    expect(forwardedLaunchUrl({ launchUrl: notes })).toBe(notes);
    expect(forwardedLaunchUrl({ launchUrl: "javascript:alert(1)" })).toBeNull();
    expect(forwardedLaunchUrl({ launchUrl: 12 })).toBeNull();
    expect(forwardedLaunchUrl(null)).toBeNull();
  });
  it("accepts an HTTPS path without dropping its query or fragment", () => {
    expect(launchUrlFromArguments(["Coach", "--open-url", `${notes}?view=book#notes`])).toBe(
      `${notes}?view=book#notes`,
    );
  });

  it("does not treat unrelated arguments or bare URLs as a launch request", () => {
    expect(launchUrlFromArguments(["Coach", notes])).toBeNull();
    expect(launchUrlFromArguments(["Coach", "--inspect", "--open-url"])).toBeNull();
  });

  it.each([
    "javascript:alert(1)",
    "file:///etc/passwd",
    "data:text/html,test",
    "about:blank",
    "http://example.com/",
    "https://user:password@example.com/",
    "not a URL",
    "--inspect",
    `https://example.com/${"a".repeat(8192)}`,
  ])("rejects executable, credential-bearing or otherwise unsupported input: %s", (value) => {
    expect(validatedLaunchUrl(value)).toBeNull();
  });

  it("does not use the shortcut to expand the native tab API beyond HTTPS", () => {
    expect(validatedLaunchUrl("http://127.0.0.1:4318/")).toBeNull();
    expect(validatedLaunchUrl("http://192.168.1.2:4318/")).toBeNull();
  });

  it("retains the newest valid request until the shell consumes it once", () => {
    const inbox = new LaunchUrlInbox();
    inbox.enqueue(notes);
    inbox.enqueue(`${notes}?view=week`);
    inbox.enqueue("file:///etc/passwd");
    expect(inbox.take()).toBe(`${notes}?view=week`);
    expect(inbox.take()).toBeNull();
  });
});

describe("Today shortcut", () => {
  it("reads --open-today from arguments and the second-instance payload", () => {
    expect(launchTodayFromArguments(["/opt/coach/Lattice", "--open-today"])).toBe(true);
    expect(launchTodayFromArguments(["/opt/coach/Lattice"])).toBe(false);
    expect(forwardedLaunchToday({ launchToday: true })).toBe(true);
    expect(forwardedLaunchToday({ launchToday: "yes" })).toBe(false);
    expect(forwardedLaunchToday(null)).toBe(false);
  });
});
