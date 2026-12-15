import type { ReactNode } from "react";
import type { MarkdownContainer } from "./workspace-markdown-syntax";

export interface MarkdownEditorRow {
  containers: readonly MarkdownContainer[];
  element: ReactNode;
}

type MarkdownLayout =
  | { row: ReactNode }
  | { container: MarkdownContainer; children: MarkdownLayout[] };

/** Groups existing source-row editors under their semantic Markdown containers. */
export function renderMarkdownStructure(
  rows: readonly MarkdownEditorRow[],
  footnotes: ReadonlyMap<string, number>,
  onFootnoteBack: (identifier: string) => void,
) {
  const layout: MarkdownLayout[] = [];
  const groups = new Map<MarkdownContainer, MarkdownLayout[]>();
  for (const row of rows) {
    let children = layout;
    for (const container of row.containers) {
      let group = groups.get(container);
      if (!group) {
        group = [];
        groups.set(container, group);
        children.push({ container, children: group });
      }
      children = group;
    }
    children.push({ row: row.element });
  }

  const render = (block: MarkdownLayout): ReactNode => {
    if ("row" in block) return block.row;
    const { container } = block;
    const children = block.children.map(render);
    const key = `${container.kind}-${container.startLine}-${container.column}`;
    switch (container.kind) {
      case "blockquote":
        return (
          <blockquote className="ws-view-quote" key={key}>
            {children}
          </blockquote>
        );
      case "list":
        return container.ordered ? (
          <ol className="ws-markdown-list" key={key} start={container.startNumber}>
            {children}
          </ol>
        ) : (
          <ul className="ws-markdown-list" key={key}>
            {children}
          </ul>
        );
      case "listItem":
        return (
          <li className="ws-markdown-list-item" key={key}>
            {children}
          </li>
        );
      case "footnote": {
        const number = footnotes.get(container.identifier);
        const label = number ? `Footnote ${number}` : `Footnote ${container.label}`;
        return (
          <section
            aria-label={label}
            className="ws-markdown-footnote"
            data-md-footnote-definition={container.identifier}
            key={key}
            tabIndex={-1}
          >
            <header>
              <strong>{label}</strong>
              {number && (
                <button
                  aria-label={`Back to footnote ${number} reference`}
                  className="ws-inline-link"
                  data-md-footnote-back={container.identifier}
                  onClick={() => onFootnoteBack(container.identifier)}
                  type="button"
                >
                  Back to reference
                </button>
              )}
            </header>
            {children}
          </section>
        );
      }
    }
  };
  return layout.map(render);
}
