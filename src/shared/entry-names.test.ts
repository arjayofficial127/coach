import { describe, expect, it } from "vitest";
import { nextAvailableName, splitNumberedName } from "./entry-names";

describe("splitNumberedName", () => {
  it("separates a trailing number from the stem", () => {
    expect(splitNumberedName("note 3.md")).toEqual({ stem: "note", number: 3, extension: ".md" });
    expect(splitNumberedName("note.md")).toEqual({ stem: "note", number: 0, extension: ".md" });
    expect(splitNumberedName("Q4 2026 review.md")).toEqual({
      stem: "Q4 2026 review",
      number: 0,
      extension: ".md",
    });
    expect(splitNumberedName("2026-09-03.md")).toEqual({
      stem: "2026-09-03",
      number: 0,
      extension: ".md",
    });
    expect(splitNumberedName("Inbox 2", "folder")).toEqual({
      stem: "Inbox",
      number: 2,
      extension: "",
    });
  });
});

describe("nextAvailableName", () => {
  it("keeps the original name when nothing claims it", () => {
    expect(nextAvailableName("name.md", ["other.md"])).toBe("name.md");
  });

  it("fills the lowest free number in a numbered run", () => {
    const taken = ["name.md", "name 1.md", "name 2.md", "name 4.md"];
    expect(nextAvailableName("name.md", taken)).toBe("name 3.md");
  });

  it("counts up from a name that already carries a number", () => {
    expect(nextAvailableName("name 2.md", ["name 2.md"])).toBe("name 3.md");
    expect(nextAvailableName("name 2.md", ["name 2.md", "name 3.md"])).toBe("name 4.md");
  });

  it("numbers with a plain space, never parentheses or a copy suffix", () => {
    expect(nextAvailableName("catch this bros.md", ["catch this bros.md"])).toBe(
      "catch this bros 1.md",
    );
  });

  it("ignores case when deciding a name is taken, as Windows does", () => {
    expect(nextAvailableName("Name.md", ["name.md"])).toBe("Name 1.md");
  });

  it("numbers folders without inventing an extension", () => {
    expect(nextAvailableName("Notes", ["notes"], "folder")).toBe("Notes 1");
    expect(nextAvailableName("Notes 2", ["Notes 2"], "folder")).toBe("Notes 3");
  });

  it("keeps a dotted stem intact", () => {
    expect(nextAvailableName("v1.2 plan.md", ["v1.2 plan.md"])).toBe("v1.2 plan 1.md");
  });

  it("refuses instead of numbering past a sane limit", () => {
    const taken = ["n.md", ...Array.from({ length: 999 }, (_, index) => `n ${index + 1}.md`)];
    expect(() => nextAvailableName("n.md", taken)).toThrow(/Rename one/);
  });
});
