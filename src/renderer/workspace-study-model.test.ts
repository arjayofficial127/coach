import { expect, it } from "vitest";
import {
  type CoachCanvasNode,
  newCoachCanvas,
  parseCoachCanvas,
  writeCoachCanvas,
} from "../shared/coach-canvas";
import { studyEmbed, studyLayout, studyOrder } from "./workspace-study-model";

it("keeps different list orders with the same portable board items", () => {
  const nodes: CoachCanvasNode[] = ["B", "A"].map((id) => ({
    id,
    type: "text",
    text: id,
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    coach: { compact: true, contentZoom: 0.8, expandedHeight: 300 },
  }));
  const board = newCoachCanvas();
  const initial = studyLayout(null);
  const study = {
    mode: "list",
    active: "read",
    views: [
      { ...initial.views[0], id: "read", order: ["A", "B"], group: "type" },
      { ...initial.views[0], id: "plan", order: ["B", "A"] },
    ],
  };
  const reopened = parseCoachCanvas(
    writeCoachCanvas({ ...board, nodes, coach: { ...board.coach, study } }),
  );
  const layout = studyLayout(reopened?.coach.study);
  expect(layout.active).toBe("read");
  expect(
    layout.views.map((view) => studyOrder(reopened?.nodes ?? [], view).map((node) => node.id)),
  ).toEqual([
    ["A", "B"],
    ["B", "A"],
  ]);
  expect(reopened?.nodes[0]?.coach).toMatchObject({
    compact: true,
    contentZoom: 0.8,
    expandedHeight: 300,
  });
});

it("only assigns HTTPS previews and recognizes YouTube by exact hostname", () => {
  expect(studyEmbed("https://youtu.be/abcdefghijk")).toBe(
    "https://www.youtube-nocookie.com/embed/abcdefghijk",
  );
  expect(studyEmbed("https://fake-youtube.com/?v=abcdefghijk")).toBe(
    "https://fake-youtube.com/?v=abcdefghijk",
  );
  expect(studyEmbed("file:///home/test.md")).toBeNull();
  expect(studyEmbed("https://user@example.org/")).toBeNull();
});
