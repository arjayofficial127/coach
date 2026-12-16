import { type ReactNode, type TextareaHTMLAttributes, useRef } from "react";
import { markdownDisplayPosition } from "./markdown-command-target";
import { markdownRenderedOffset } from "./workspace-markdown-syntax";
import "./workspace-markdown-input.css";

export function WorkspaceMarkdownInput({
  preview,
  start,
  source,
  cell = false,
  previewOnly = false,
  bind,
  className = "ws-view-line",
  ...input
}: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  preview: ReactNode;
  start: number;
  source: string;
  cell?: boolean;
  previewOnly?: boolean;
  bind?: (node: HTMLTextAreaElement | null) => void;
}) {
  const field = useRef<HTMLTextAreaElement | null>(null);
  if (previewOnly) return <div className="ws-markdown-rendered-line">{preview}</div>;
  return (
    <div className="ws-markdown-inline-field">
      <textarea
        {...input}
        ref={(node) => {
          field.current = node;
          bind?.(node);
        }}
        className={`${className} ws-markdown-syntax-input`}
        rows={input.rows ?? 1}
        data-action-popover="none"
        data-md-start={start}
        data-md-source={source}
        data-md-cell={cell || undefined}
      />
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: The paired native textarea already handles focus and keyboard editing. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Clicking formatted text places the caret in its paired native textarea. */}
      <div
        className="ws-view-line ws-markdown-rendered-line"
        onClick={(event) => {
          const textarea = field.current;
          if (!textarea || textarea.disabled || window.getSelection()?.isCollapsed === false)
            return;
          const caret = document.caretRangeFromPoint?.(event.clientX, event.clientY);
          const text = caret?.startContainer;
          const token = text?.parentElement?.closest<HTMLElement>("[data-md-text-start]");
          let sourceOffset = source.length;
          if (token && event.currentTarget.contains(token)) {
            const from = Number(token.dataset.mdTextStart) - start;
            const to =
              token.dataset.mdTextEnd === undefined
                ? from
                : Number(token.dataset.mdTextEnd) - start;
            const displayed = token.textContent ?? "";
            const offset = text?.nodeType === Node.TEXT_NODE ? (caret?.startOffset ?? 0) : 0;
            sourceOffset = from + markdownRenderedOffset(source.slice(from, to), displayed, offset);
          }
          const position = markdownDisplayPosition(source, sourceOffset, cell);
          textarea.focus({ preventScroll: true });
          textarea.setSelectionRange(position, position);
        }}
      >
        {preview}
      </div>
    </div>
  );
}
