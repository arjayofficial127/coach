import { type CoachCanvasNode, canvasNodeKind, canvasNodeTitle } from "../shared/coach-canvas";

export interface StudyListView {
  id: string;
  name: string;
  group: "none" | "type" | "layer";
  sort: "manual" | "title" | "title-desc" | "type";
  order: string[];
}

export const firstStudyView: StudyListView = {
  id: "items",
  name: "All items",
  group: "none",
  sort: "manual",
  order: [],
};

export function studyLayout(value: unknown) {
  const saved = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const views: StudyListView[] = [];
  if (Array.isArray(saved.views)) {
    for (const entry of saved.views.slice(0, 32)) {
      if (
        !entry ||
        typeof entry.id !== "string" ||
        !entry.id ||
        views.some((v) => v.id === entry.id)
      )
        continue;
      views.push({
        id: entry.id,
        name:
          typeof entry.name === "string" && entry.name.trim()
            ? entry.name.trim().slice(0, 80)
            : "List",
        group: entry.group === "type" || entry.group === "layer" ? entry.group : "none",
        sort:
          entry.sort === "title" || entry.sort === "title-desc" || entry.sort === "type"
            ? entry.sort
            : "manual",
        order: Array.isArray(entry.order)
          ? entry.order.filter((id: unknown): id is string => typeof id === "string").slice(0, 2000)
          : [],
      });
    }
  }
  if (!views.length) views.push(firstStudyView);
  return {
    mode: saved.mode === "list" ? ("list" as const) : ("freeboard" as const),
    views,
    active: views.find((view) => view.id === saved.active)?.id ?? views[0]?.id ?? firstStudyView.id,
  };
}

export function youtubeEmbed(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split("/").filter(Boolean);
  const id =
    host === "youtu.be"
      ? segments[0]
      : ["youtube.com", "www.youtube.com", "m.youtube.com", "www.youtube-nocookie.com"].includes(
            host,
          )
        ? (url.searchParams.get("v") ??
          (["embed", "shorts", "live"].includes(segments[0] ?? "") ? segments[1] : null))
        : null;
  return id && /^[\w-]{11}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
}

export function studyEmbed(source: string): string | null {
  try {
    const url = new URL(source);
    return url.protocol === "https:" && !url.username && !url.password
      ? (youtubeEmbed(url) ?? url.href)
      : null;
  } catch {
    return null;
  }
}

export function studyItemType(node: CoachCanvasNode): string {
  if (node.type === "link") {
    const embed = studyEmbed(node.url);
    return embed?.startsWith("https://www.youtube-nocookie.com/embed/") ? "YouTube" : "Web link";
  }
  return {
    text: "Text",
    group: "Frame",
    note: node.type === "file" && node.file.toLowerCase().endsWith(".text") ? "Text" : "Markdown",
    image: "Image",
    pdf: "PDF",
    file: "File",
    link: "Web link",
  }[canvasNodeKind(node)];
}

export function studyOrder(nodes: readonly CoachCanvasNode[], view: StudyListView) {
  const rank = new Map(view.order.map((id, index) => [id, index]));
  return [...nodes].sort((a, b) => {
    const compareTitle = () =>
      canvasNodeTitle(a).localeCompare(canvasNodeTitle(b), undefined, {
        numeric: true,
        sensitivity: "base",
      });
    if (view.sort === "title") return compareTitle();
    if (view.sort === "title-desc") return -compareTitle();
    if (view.sort === "type")
      return studyItemType(a).localeCompare(studyItemType(b)) || compareTitle();
    return (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || 0;
  });
}
