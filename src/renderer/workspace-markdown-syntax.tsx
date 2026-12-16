import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { createElement, type ReactNode } from "react";

interface SourcePoint {
  line: number;
  column: number;
  offset?: number;
}

type HeadingDepth = 1 | 2 | 3 | 4 | 5 | 6;

export interface MarkdownHeading {
  depth: HeadingDepth;
  endLine: number;
  offset: number;
  label: string;
}

interface SyntaxNode {
  type: string;
  position?: { start: SourcePoint; end: SourcePoint };
  children?: readonly SyntaxNode[];
  value?: string;
  identifier?: string;
  label?: string | null;
  url?: string;
  title?: string | null;
  alt?: string | null;
  depth?: HeadingDepth;
  ordered?: boolean | null;
  start?: number | null;
  lang?: string | null;
  align?: readonly ("left" | "right" | "center" | null)[] | null;
}

export interface MarkdownInlineActions {
  onLink?: (target: string) => void;
  renderAsset?: (target: string, alt: string) => ReactNode;
  onFootnote?: (identifier: string, offset: number) => void;
}

export type MarkdownContainer = {
  startLine: number;
  column: number;
} & (
  | { kind: "blockquote" }
  | { kind: "listItem"; ordinal?: number }
  | { kind: "list"; ordered: boolean; startNumber?: number }
  | { kind: "footnote"; identifier: string; label: string }
);

const extensions = [gfm()];
const mdastExtensions = [gfmFromMarkdown()];
const inlineContainers = new Set(["paragraph", "heading", "tableCell"]);
const inlineTags: Record<string, "strong" | "em" | "del"> = {
  strong: "strong",
  emphasis: "em",
  delete: "del",
};

function headingText(node: SyntaxNode): string {
  return node.value ?? node.alt ?? node.children?.map(headingText).join("") ?? "";
}

function markdownContainer(node: SyntaxNode, ordinal?: number): MarkdownContainer | undefined {
  if (!node.position) return;
  const location = {
    startLine: node.position.start.line - 1,
    column: node.position.start.column - 1,
  };
  switch (node.type) {
    case "blockquote":
      return { ...location, kind: "blockquote" };
    case "listItem":
      return { ...location, kind: "listItem", ordinal };
    case "list":
      return {
        ...location,
        kind: "list",
        ordered: Boolean(node.ordered),
        startNumber: node.start ?? undefined,
      };
    case "footnoteDefinition":
      if (node.identifier) {
        return {
          ...location,
          kind: "footnote",
          identifier: node.identifier,
          label: node.label ?? node.identifier,
        };
      }
  }
}

export function parseWorkspaceMarkdown(source: string) {
  const tree: SyntaxNode = fromMarkdown(source, { extensions, mdastExtensions });
  const definitions = new Map<string, SyntaxNode>();
  const footnotes = new Map<string, number>();
  const lines = new Map<number, SyntaxNode[]>();
  const containers = new Map<number, readonly MarkdownContainer[]>();
  const code = new Map<number, { endLine: number; language: string; value: string }>();
  const headings = new Map<number, MarkdownHeading>();
  const tables = new Map<
    number,
    { endLine: number; align: SyntaxNode["align"]; rowColumns: ReadonlyMap<number, number> }
  >();
  const thematicBreaks = new Set<number>();
  const linkTargets = new Set<string>();

  const visit = (
    node: SyntaxNode,
    ancestors: readonly MarkdownContainer[] = [],
    ordinal?: number,
  ) => {
    const container = markdownContainer(node, ordinal);
    const parents = container ? [...ancestors, container] : ancestors;
    if (container && node.position) {
      for (let line = container.startLine; line < node.position.end.line; line++) {
        containers.set(line, parents);
      }
    }
    if (node.url && (node.type === "image" || node.type === "link" || node.type === "definition"))
      linkTargets.add(node.url);
    if (node.type === "definition" && node.identifier && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node);
    }
    if (node.type === "footnoteReference" && node.identifier && !footnotes.has(node.identifier)) {
      footnotes.set(node.identifier, footnotes.size + 1);
    }
    if (node.type === "heading" && node.depth && node.position) {
      headings.set(node.position.start.line - 1, {
        depth: node.depth,
        endLine: node.position.end.line - 1,
        offset: node.position.start.offset ?? 0,
        label: headingText(node).replace(/\s+/g, " ").trim(),
      });
    }
    if (node.type === "thematicBreak" && node.position) {
      thematicBreaks.add(node.position.start.line - 1);
    }
    if (node.type === "code" && node.position) {
      code.set(node.position.start.line - 1, {
        endLine: node.position.end.line - 1,
        language: node.lang ?? "Code",
        value: node.value ?? "",
      });
    }
    if (node.type === "table" && node.position) {
      const rowColumns = new Map<number, number>();
      for (const row of node.children ?? []) {
        if (row.position)
          rowColumns.set(row.position.start.line - 1, row.position.start.column - 1);
      }
      tables.set(node.position.start.line - 1, {
        endLine: node.position.end.line - 1,
        align: node.align,
        rowColumns,
      });
    }
    if (node.position && inlineContainers.has(node.type)) {
      for (const child of node.children ?? []) {
        if (!child.position) continue;
        for (let line = child.position.start.line - 1; line < child.position.end.line; line++) {
          const entries = lines.get(line);
          if (entries) entries.push(child);
          else lines.set(line, [child]);
        }
      }
    }
    const startNumber =
      container?.kind === "list" && container.ordered ? (container.startNumber ?? 1) : undefined;
    for (const [index, child] of (node.children ?? []).entries()) {
      visit(child, parents, startNumber === undefined ? undefined : startNumber + index);
    }
    if (container?.kind === "list" && node.position) {
      let previousItem: MarkdownContainer | undefined;
      for (let line = container.startLine; line < node.position.end.line; line++) {
        const row = containers.get(line);
        const item = row?.[parents.length];
        if (item?.kind === "listItem") previousItem = item;
        // A blank source row between items still belongs inside an editable list item.
        else if (row === parents && previousItem) containers.set(line, [...parents, previousItem]);
      }
    }
  };
  visit(tree);

  const renderLine = (
    line: number,
    start: number,
    end: number,
    actions: MarkdownInlineActions,
    preserveWhitespace = false,
  ) => {
    const text = (value: string, from: number, to: number) => (
      <span key={`${from}-${to}`} data-md-text-start={from} data-md-text-end={to}>
        {value}
      </span>
    );
    const overlaps = (node: SyntaxNode) => {
      const from = node.position?.start.offset;
      const to = node.position?.end.offset;
      return from !== undefined && to !== undefined && from < end && to > start;
    };
    const render = (node: SyntaxNode): ReactNode => {
      const from = node.position?.start.offset;
      const to = node.position?.end.offset;
      if (from === undefined || to === undefined || !overlaps(node)) return null;
      const clippedStart = Math.max(from, start);
      const clippedEnd = Math.min(to, end);
      const key = `${node.type}-${from}`;
      const whole = from >= start && to <= end;
      if (node.type === "text") {
        return text(
          whole ? (node.value ?? "") : source.slice(clippedStart, clippedEnd),
          clippedStart,
          clippedEnd,
        );
      }
      if (node.type === "inlineCode" && whole) {
        const backticks = /^`+/.exec(source.slice(from, to))?.[0].length ?? 0;
        return <code key={key}>{text(node.value ?? "", from + backticks, to - backticks)}</code>;
      }
      const tag = inlineTags[node.type];
      if (tag) return createElement(tag, { key }, node.children?.map(render));
      const reference = node.identifier && footnotes.get(node.identifier);
      if (node.type === "footnoteReference" && node.identifier && reference && whole) {
        const identifier = node.identifier;
        return (
          <sup key={key} className="ws-markdown-footnote-reference">
            <button
              type="button"
              className="ws-inline-link"
              aria-label={`Go to footnote ${reference}`}
              data-md-footnote-reference={identifier}
              data-md-footnote-offset={from}
              onClick={(event) => {
                event.stopPropagation();
                actions.onFootnote?.(identifier, from);
              }}
            >
              {reference}
            </button>
          </sup>
        );
      }
      const definition = node.identifier ? definitions.get(node.identifier) : undefined;
      const url = node.url ?? definition?.url;
      if (url && (node.type === "link" || node.type === "linkReference")) {
        const label = node.children?.map(render);
        return actions.onLink ? (
          <button
            className="ws-inline-link"
            key={key}
            title={node.title ?? definition?.title ?? url}
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              actions.onLink?.(url);
            }}
          >
            {label}
          </button>
        ) : (
          <span className="ws-markdown-link-label" key={key}>
            {label}
          </span>
        );
      }
      if (url && whole && (node.type === "image" || node.type === "imageReference")) {
        const alt = node.alt ?? "";
        return (
          <span className="ws-markdown-inline-image" key={key} data-md-text-start={from}>
            {actions.renderAsset?.(url, alt) ?? alt}
          </span>
        );
      }
      return text(source.slice(clippedStart, clippedEnd), clippedStart, clippedEnd);
    };

    const nodes = lines.get(line)?.filter(overlaps);
    if (!nodes?.length) return text(source.slice(start, end), start, end);
    const rendered = nodes.map(render);
    if (!preserveWhitespace) return rendered;
    const first = Math.max(start, nodes[0]?.position?.start.offset ?? start);
    const last = Math.min(end, nodes.at(-1)?.position?.end.offset ?? end);
    const leading = source.slice(start, first);
    const trailing = source.slice(last, end);
    return [
      /^[\t ]+$/.test(leading) && text(leading, start, first),
      ...rendered,
      /^[\t ]+$/.test(trailing) && text(trailing, last, end),
    ];
  };

  return { linkTargets, renderLine, headings, tables, thematicBreaks, containers, code, footnotes };
}

/** Maps displayed text back over a Markdown escape or character reference. */
export function markdownRenderedOffset(source: string, displayed: string, offset: number): number {
  if (source === displayed) return offset;
  let raw = 0;
  for (let index = 0; index < Math.min(offset, displayed.length); index++) {
    if (source[raw] === "\\" && source[raw + 1] === displayed[index]) raw++;
    else if (source[raw] !== displayed[index] && source[raw] === "&") {
      const reference = /^&(?:#[xX][\da-fA-F]+|#\d+|[a-zA-Z][\da-zA-Z]+);/.exec(source.slice(raw));
      if (reference) raw += reference[0].length - 1;
    } else if (source[raw] !== displayed[index]) {
      const next = source.indexOf(displayed[index] ?? "", raw);
      if (next >= 0) raw = next;
    }
    raw++;
  }
  return Math.min(raw, source.length);
}
