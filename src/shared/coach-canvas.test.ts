import { describe, expect, it } from "vitest";
import {
  addEdge,
  addLayer,
  addNodes,
  assignLayer,
  canvasAssetsFolder,
  canvasNodeKind,
  canvasNodeTitle,
  coachCanvasProblem,
  colorValue,
  desktopRelativeVaultPath,
  duplicateNodes,
  isNodeLocked,
  isNodeVisible,
  moveLayer,
  moveNodes,
  newCoachCanvas,
  nodesCarriedByGroups,
  nodesInDrawOrder,
  parseCoachCanvas,
  removeLayer,
  removeNodes,
  reorderNodes,
  unionBounds,
  updateLayer,
  vaultPathForDesktopEntry,
  writeCoachCanvas,
} from "./coach-canvas";

const image = (id: string, x = 0, y = 0, layer?: string) => ({
  id,
  type: "file" as const,
  file: `Desktops/Desk-1234/Files/Board.assets/${id}.png`,
  x,
  y,
  width: 200,
  height: 100,
  ...(layer ? { coach: { layer } } : {}),
});

describe("coach canvas format", () => {
  it("opens a plain Obsidian canvas and fills in Coach metadata without touching the nodes", () => {
    const parsed = parseCoachCanvas(
      JSON.stringify({
        nodes: [
          { id: "a", type: "text", text: "# Hello", x: 0, y: 0, width: 200, height: 100 },
          { id: "b", type: "file", file: "Photos/cat.jpg", x: 10, y: 20, width: 300, height: 200 },
          {
            id: "c",
            type: "link",
            url: "https://example.com",
            x: 0,
            y: 300,
            width: 400,
            height: 240,
          },
          { id: "d", type: "group", label: "Frame", x: -50, y: -50, width: 900, height: 700 },
        ],
        edges: [{ id: "e", fromNode: "a", toNode: "b", toEnd: "arrow" }],
        somethingElse: { kept: true },
      }),
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.coach.layers).toEqual([
      { id: "layer-1", name: "Layer 1", visible: true, locked: false },
    ]);
    expect(parsed?.nodes.map((node) => node.coach?.layer)).toEqual([
      "layer-1",
      "layer-1",
      "layer-1",
      "layer-1",
    ]);
    expect(parsed?.somethingElse).toEqual({ kept: true });
    expect(parsed?.edges).toHaveLength(1);
    const kinds = parsed?.nodes.map(canvasNodeKind);
    expect(kinds).toEqual(["text", "image", "link", "group"]);
  });

  it("refuses malformed boards instead of dropping items", () => {
    expect(parseCoachCanvas("not json")).toBeNull();
    expect(parseCoachCanvas(JSON.stringify({ nodes: [{ id: "a" }] }))).toBeNull();
    expect(
      parseCoachCanvas(
        JSON.stringify({
          nodes: [{ id: "a", type: "text", text: "", x: 0, y: 0, width: 0, height: 10 }],
        }),
      ),
    ).toBeNull();
    expect(
      parseCoachCanvas(
        JSON.stringify({
          nodes: [
            { id: "a", type: "text", text: "", x: 0, y: 0, width: 10, height: 10 },
            { id: "a", type: "text", text: "", x: 0, y: 0, width: 10, height: 10 },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      parseCoachCanvas(
        JSON.stringify({
          nodes: [{ id: "a", type: "text", text: "", x: 0, y: 0, width: 10, height: 10 }],
          edges: [{ id: "e", fromNode: "a", toNode: "missing" }],
        }),
      ),
    ).toBeNull();
    expect(coachCanvasProblem("{}")).toBeNull();
    expect(coachCanvasProblem("[]")).toMatch(/JSON Canvas/);
  });

  it("round-trips through write with nodes in draw order and undefined fields removed", () => {
    let document = newCoachCanvas();
    const upper = addLayer(document, "Notes");
    document = upper.document;
    document = addNodes(document, [
      image("top", 0, 0, upper.id),
      image("bottom", 0, 0, "layer-1"),
      { ...image("second"), coach: { layer: "layer-1", opacity: undefined } },
    ]);
    const written = writeCoachCanvas(document);
    expect(written.endsWith("\n")).toBe(true);
    expect(written).not.toContain("undefined");
    const reparsed = parseCoachCanvas(written);
    expect(reparsed?.nodes.map((node) => node.id)).toEqual(["bottom", "second", "top"]);
    expect(reparsed?.coach.layers.map((layer) => layer.name)).toEqual(["Layer 1", "Notes"]);
  });

  it("stacks by layer order first, then array order within a layer", () => {
    let document = newCoachCanvas();
    const notes = addLayer(document, "Notes");
    document = addNodes(notes.document, [
      image("n1", 0, 0, notes.id),
      image("b1", 0, 0, "layer-1"),
      image("b2", 0, 0, "layer-1"),
    ]);
    expect(nodesInDrawOrder(document).map((node) => node.id)).toEqual(["b1", "b2", "n1"]);
    document = reorderNodes(document, ["b1"], "front");
    expect(nodesInDrawOrder(document).map((node) => node.id)).toEqual(["b2", "b1", "n1"]);
    document = reorderNodes(document, ["b1"], "backward");
    expect(nodesInDrawOrder(document).map((node) => node.id)).toEqual(["b1", "b2", "n1"]);
    document = reorderNodes(document, ["b1"], "forward");
    expect(nodesInDrawOrder(document).map((node) => node.id)).toEqual(["b2", "b1", "n1"]);
    document = moveLayer(document, notes.id, "down");
    expect(nodesInDrawOrder(document).map((node) => node.id)).toEqual(["n1", "b2", "b1"]);
  });

  it("hides and locks through layers and keeps the last layer", () => {
    let document = newCoachCanvas();
    const extra = addLayer(document);
    document = addNodes(extra.document, [image("a", 0, 0, extra.id), image("b")]);
    document = updateLayer(document, extra.id, { visible: false, locked: true, name: "  " });
    const a = document.nodes.find((node) => node.id === "a");
    const b = document.nodes.find((node) => node.id === "b");
    if (!a || !b) throw new Error("nodes missing");
    expect(isNodeVisible(document, a)).toBe(false);
    expect(isNodeLocked(document, a)).toBe(true);
    expect(isNodeVisible(document, b)).toBe(true);
    expect(document.coach.layers[1]?.name).toBe("Layer 2");
    document = removeLayer(document, extra.id);
    expect(document.coach.layers).toHaveLength(1);
    expect(document.nodes.find((node) => node.id === "a")?.coach?.layer).toBe("layer-1");
    expect(removeLayer(document, "layer-1").coach.layers).toHaveLength(1);
    document = assignLayer(document, ["a"], "nope");
    expect(document.nodes.find((node) => node.id === "a")?.coach?.layer).toBe("layer-1");
  });

  it("moves, duplicates and removes nodes together with their connections", () => {
    let document = addNodes(newCoachCanvas(), [image("a"), image("b", 500, 0)]);
    document = addEdge(document, { fromNode: "a", toNode: "b", toEnd: "arrow" });
    expect(document.edges).toHaveLength(1);
    document = moveNodes(document, ["a"], 10.4, -5.6);
    expect(document.nodes[0]).toMatchObject({ x: 10, y: -6 });
    const duplicated = duplicateNodes(document, ["a", "b"]);
    expect(duplicated.ids).toHaveLength(2);
    expect(duplicated.document.nodes).toHaveLength(4);
    expect(duplicated.document.edges).toHaveLength(2);
    const removed = removeNodes(duplicated.document, ["a"]);
    expect(removed.nodes.map((node) => node.id)).not.toContain("a");
    expect(removed.edges).toHaveLength(1);
    expect(addEdge(document, { fromNode: "a", toNode: "a" }).edges).toHaveLength(1);
  });

  it("carries items that sit inside a selected frame", () => {
    const document = addNodes(newCoachCanvas(), [
      { id: "frame", type: "group", x: 0, y: 0, width: 1000, height: 1000 },
      image("inside", 10, 10),
      image("outside", 2000, 2000),
      { ...image("locked", 20, 20), coach: { locked: true } },
    ]);
    expect([...nodesCarriedByGroups(document, ["frame"])].sort()).toEqual(["frame", "inside"]);
    expect(unionBounds(document.nodes)).toEqual({ x: 0, y: 0, width: 2200, height: 2100 });
  });

  it("derives titles, colors and asset locations", () => {
    expect(
      canvasNodeTitle({
        id: "t",
        type: "text",
        text: "\n## Plan\nmore",
        x: 0,
        y: 0,
        width: 1,
        height: 1,
      }),
    ).toBe("Plan");
    expect(
      canvasNodeTitle({
        id: "l",
        type: "link",
        url: "https://example.com/a",
        x: 0,
        y: 0,
        width: 1,
        height: 1,
      }),
    ).toBe("example.com");
    expect(canvasNodeTitle(image("shot"))).toBe("shot.png");
    expect(colorValue("6")).toBe("#8b7cf6");
    expect(colorValue("#12ab34")).toBe("#12ab34");
    expect(colorValue("red")).toBeNull();
    expect(canvasAssetsFolder("Files/Board.canvas")).toBe("Files/Board.assets");
    expect(canvasAssetsFolder("Board.canvas")).toBe("Board.assets");
    expect(vaultPathForDesktopEntry("Desk-1234", "Files/a.png")).toBe(
      "Desktops/Desk-1234/Files/a.png",
    );
    expect(desktopRelativeVaultPath("Desk-1234", "Desktops/Desk-1234/Files/a.png")).toBe(
      "Files/a.png",
    );
    expect(desktopRelativeVaultPath("Desk-1234", "Desktops/Other/Files/a.png")).toBeNull();
  });
});
