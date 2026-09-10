import { describe, expect, it } from "vitest";
import { addNodes, newCoachCanvas, updateLayer } from "../shared/coach-canvas";
import {
  alignNodes,
  autoSides,
  classifyPastedText,
  defaultNodeSize,
  EMPTY_HISTORY,
  edgeGeometry,
  fitViewport,
  nodeAtPoint,
  nodesInRect,
  panBy,
  parseStoredViewport,
  placeNewNodes,
  pushHistory,
  redoHistory,
  resizeBounds,
  screenToWorld,
  snapBounds,
  undoHistory,
  wheelIntent,
  worldToScreen,
  zoomAround,
  zoomStep,
} from "./workspace-canvas-model";

const box = (id: string, x: number, y: number, width = 100, height = 50) => ({
  id,
  type: "text" as const,
  text: id,
  x,
  y,
  width,
  height,
});

describe("canvas viewport", () => {
  it("keeps the point under the cursor fixed while zooming", () => {
    const viewport = { x: 100, y: 50, zoom: 1 };
    const anchor = { x: 300, y: 200 };
    const before = screenToWorld(viewport, anchor);
    const zoomed = zoomAround(viewport, anchor, 2);
    expect(zoomed.zoom).toBe(2);
    expect(screenToWorld(zoomed, anchor)).toEqual(before);
    expect(worldToScreen(zoomed, before)).toEqual(anchor);
    expect(zoomAround(viewport, anchor, 100).zoom).toBe(8);
    expect(zoomAround(viewport, anchor, 0).zoom).toBe(0.05);
  });

  it("steps through preset zoom levels and pans in stage pixels", () => {
    const viewport = { x: 0, y: 0, zoom: 1 };
    expect(zoomStep(viewport, { x: 0, y: 0 }, 1).zoom).toBe(1.5);
    expect(zoomStep(viewport, { x: 0, y: 0 }, -1).zoom).toBe(0.75);
    expect(panBy({ x: 0, y: 0, zoom: 2 }, 20, -10)).toEqual({ x: -10, y: 5, zoom: 2 });
  });

  it("fits content into the stage without zooming past 100%", () => {
    const fitted = fitViewport(
      { x: 0, y: 0, width: 2000, height: 1000 },
      { width: 1000, height: 600 },
    );
    expect(fitted.zoom).toBeCloseTo((1000 - 128) / 2000, 5);
    const centre = screenToWorld(fitted, { x: 500, y: 300 });
    expect(centre.x).toBeCloseTo(1000, 5);
    expect(centre.y).toBeCloseTo(500, 5);
    expect(
      fitViewport({ x: 0, y: 0, width: 10, height: 10 }, { width: 1000, height: 600 }).zoom,
    ).toBe(1);
    expect(fitViewport(null, { width: 1000, height: 600 })).toEqual({ x: -80, y: -80, zoom: 1 });
  });

  it("restores only sane stored viewports", () => {
    expect(parseStoredViewport(JSON.stringify({ x: 1, y: 2, zoom: 40 }))).toEqual({
      x: 1,
      y: 2,
      zoom: 8,
    });
    expect(parseStoredViewport('{"x":"a"}')).toBeNull();
    expect(parseStoredViewport("nope")).toBeNull();
  });

  it("turns wheel input into pans or anchored zooms", () => {
    expect(
      wheelIntent({ ctrlKey: false, metaKey: false, deltaX: 5, deltaY: 10, deltaMode: 0 }),
    ).toEqual({
      kind: "pan",
      dx: -5,
      dy: -10,
    });
    const zoom = wheelIntent({
      ctrlKey: true,
      metaKey: false,
      deltaX: 0,
      deltaY: -100,
      deltaMode: 0,
    });
    expect(zoom.kind).toBe("zoom");
    if (zoom.kind === "zoom") expect(zoom.factor).toBeGreaterThan(1);
  });
});

describe("canvas geometry", () => {
  it("resizes from any handle with the opposite edge anchored", () => {
    const original = { x: 100, y: 100, width: 200, height: 100 };
    expect(resizeBounds(original, "se", 50, 20)).toEqual({
      x: 100,
      y: 100,
      width: 250,
      height: 120,
    });
    expect(resizeBounds(original, "nw", 50, 20)).toEqual({
      x: 150,
      y: 120,
      width: 150,
      height: 80,
    });
    expect(resizeBounds(original, "e", -500, 0)).toEqual({
      x: 100,
      y: 100,
      width: 24,
      height: 100,
    });
    const locked = resizeBounds(original, "e", 200, 0, { keepAspect: true });
    expect(locked).toEqual({ x: 100, y: 100, width: 400, height: 200 });
    const corner = resizeBounds(original, "sw", -200, 0, { keepAspect: true });
    expect(corner.width / corner.height).toBeCloseTo(2, 5);
    expect(corner.x + corner.width).toBe(300);
    const centred = resizeBounds(original, "e", 50, 0, { fromCenter: true });
    expect(centred).toEqual({ x: 50, y: 100, width: 300, height: 100 });
  });

  it("hits the topmost visible unlocked item and falls back to frames", () => {
    let document = addNodes(newCoachCanvas(), [
      { id: "frame", type: "group", x: 0, y: 0, width: 500, height: 500 },
      box("under", 10, 10),
      box("over", 10, 10),
    ]);
    expect(nodeAtPoint(document, { x: 20, y: 20 })?.id).toBe("over");
    expect(nodeAtPoint(document, { x: 400, y: 400 })?.id).toBe("frame");
    expect(nodeAtPoint(document, { x: 900, y: 900 })).toBeNull();
    document = {
      ...document,
      nodes: document.nodes.map((node) =>
        node.id === "over" ? { ...node, coach: { ...node.coach, locked: true } } : node,
      ),
    };
    expect(nodeAtPoint(document, { x: 20, y: 20 })?.id).toBe("under");
    expect(nodeAtPoint(document, { x: 20, y: 20 }, { includeLocked: true })?.id).toBe("over");
    document = updateLayer(document, "layer-1", { visible: false });
    expect(nodeAtPoint(document, { x: 20, y: 20 })).toBeNull();
    expect(nodesInRect(document, { x: 0, y: 0, width: 600, height: 600 })).toHaveLength(0);
    document = updateLayer(document, "layer-1", { visible: true });
    expect(
      nodesInRect(document, { x: 0, y: 0, width: 50, height: 50 }).map((node) => node.id),
    ).toEqual(["frame", "under"]);
    expect(
      nodesInRect(document, { x: 5, y: 5, width: 200, height: 200 }, "contain").map(
        (node) => node.id,
      ),
    ).toEqual(["under"]);
  });

  it("snaps edges and centres within a pixel threshold scaled by zoom", () => {
    const others = [{ x: 200, y: 300, width: 100, height: 100 }];
    const moving = { x: 304, y: 100, width: 50, height: 50 };
    const snapped = snapBounds(moving, others, 1);
    expect(snapped.dx).toBe(-4);
    expect(snapped.dy).toBe(0);
    expect(snapped.guides).toHaveLength(1);
    expect(snapped.guides[0]).toMatchObject({ axis: "x", position: 300 });
    expect(snapBounds({ x: 320, y: 100, width: 50, height: 50 }, others, 1).dx).toBe(0);
    expect(snapBounds({ x: 320, y: 100, width: 50, height: 50 }, others, 0.25).dx).toBe(-20);
    const centred = snapBounds({ x: 227, y: 500, width: 50, height: 50 }, others, 1);
    expect(centred.dx).toBe(-2);
  });

  it("aligns and distributes selections", () => {
    const document = addNodes(newCoachCanvas(), [
      box("a", 0, 0),
      box("b", 300, 40),
      box("c", 900, 80),
    ]);
    const left = alignNodes(document, ["a", "b", "c"], "left");
    expect(left.nodes.map((node) => node.x)).toEqual([0, 0, 0]);
    const middle = alignNodes(document, ["a", "b", "c"], "middle");
    expect(middle.nodes.map((node) => node.y)).toEqual([40, 40, 40]);
    const spread = alignNodes(document, ["a", "b", "c"], "distribute-horizontal");
    expect(spread.nodes.map((node) => node.x)).toEqual([0, 450, 900]);
    expect(alignNodes(document, ["a"], "left")).toBe(document);
  });

  it("routes connections between facing sides", () => {
    const from = { x: 0, y: 0, width: 100, height: 100 };
    const to = { x: 400, y: 0, width: 100, height: 100 };
    expect(autoSides(from, to)).toEqual(["right", "left"]);
    expect(autoSides(to, from)).toEqual(["left", "right"]);
    expect(autoSides(from, { x: 0, y: 400, width: 100, height: 100 })).toEqual(["bottom", "top"]);
    const geometry = edgeGeometry(from, to);
    expect(geometry.start).toEqual({ x: 100, y: 50 });
    expect(geometry.end).toEqual({ x: 400, y: 50 });
    expect(geometry.path.startsWith("M 100 50 C")).toBe(true);
    expect(Math.abs(geometry.endAngle)).toBeLessThan(0.001);
  });
});

describe("canvas editing helpers", () => {
  it("keeps a bounded undo history", () => {
    const first = newCoachCanvas();
    const second = addNodes(first, [box("a", 0, 0)]);
    const third = addNodes(second, [box("b", 0, 0)]);
    let history = pushHistory(EMPTY_HISTORY, first);
    history = pushHistory(history, second);
    const undone = undoHistory(history, third);
    expect(undone?.document).toBe(second);
    const redone = redoHistory(undone?.history ?? EMPTY_HISTORY, second);
    expect(redone?.document).toBe(third);
    expect(undoHistory(EMPTY_HISTORY, first)).toBeNull();
    let bounded = EMPTY_HISTORY;
    for (let index = 0; index < 5; index += 1) bounded = pushHistory(bounded, first, 3);
    expect(bounded.past).toHaveLength(3);
  });

  it("classifies pasted text", () => {
    expect(classifyPastedText("https://example.com/a.png")).toEqual({
      kind: "image-url",
      url: "https://example.com/a.png",
    });
    expect(classifyPastedText(" https://example.com/page ")).toEqual({
      kind: "url",
      url: "https://example.com/page",
    });
    expect(classifyPastedText("hello https://example.com")).toEqual({
      kind: "text",
      text: "hello https://example.com",
    });
    expect(classifyPastedText("   ")).toBeNull();
    expect(classifyPastedText("javascript:alert(1)")).toEqual({
      kind: "text",
      text: "javascript:alert(1)",
    });
  });

  it("sizes new items and places them clear of existing ones", () => {
    expect(defaultNodeSize("image", { width: 4000, height: 2000 })).toEqual({
      width: 480,
      height: 240,
    });
    expect(defaultNodeSize("image", { width: 100, height: 60 })).toEqual({
      width: 100,
      height: 60,
    });
    expect(defaultNodeSize("text")).toEqual({ width: 300, height: 160 });
    const viewport = { x: 0, y: 0, zoom: 1 };
    const stage = { width: 1000, height: 600 };
    const positions = placeNewNodes(newCoachCanvas(), viewport, stage, [
      { width: 100, height: 100 },
      { width: 100, height: 100 },
    ]);
    expect(positions).toEqual([
      { x: 388, y: 250 },
      { x: 512, y: 250 },
    ]);
    const crowded = addNodes(newCoachCanvas(), [box("existing", 380, 240, 300, 200)]);
    const moved = placeNewNodes(crowded, viewport, stage, [{ width: 100, height: 100 }]);
    expect(moved[0]?.x).toBeGreaterThan(450);
  });
});
