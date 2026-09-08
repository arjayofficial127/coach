import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icon } from "./icon";
import { extendTextToLine } from "./local-workspace-model";
import { type CommandRequest, MarkdownCommandBar } from "./markdown-command-bar";
import { executeMarkdownCommand } from "./markdown-command-operation";
import {
  type MarkdownSelection,
  markdownCaretRect,
  markdownDisplayPosition,
  markdownSlashAllowed,
  textareaMarkdownSelection,
} from "./markdown-command-target";
import type { MarkdownCommand } from "./markdown-commands";
import { WorkspaceMarkdownEditor } from "./workspace-markdown-editor";

interface Revision {
  content: string;
  selection: MarkdownSelection;
}

export function WorkspaceCommandEditor({
  content,
  onChange,
  mode,
  onSwitchMode,
  onEmbed,
  disabled,
  sourceRef,
  onTitleFocus,
  onMenuOpen,
  onAction,
  availableActions = [],
}: {
  content: string;
  onChange: (content: string) => void;
  mode: "view" | "code";
  onSwitchMode: (mode: "view" | "code") => void;
  onEmbed?: (target: string) => ReactNode;
  disabled: boolean;
  sourceRef: RefObject<HTMLTextAreaElement | null>;
  onTitleFocus: (column: number) => void;
  onMenuOpen: (open: boolean) => void;
  onAction: (id: string) => void;
  availableActions?: string[];
}) {
  const [request, setRequest] = useState<CommandRequest | null>(null);
  const [focus, setFocus] = useState({ start: 0, end: 0, version: 0 });
  const [notice, setNotice] = useState("");
  const [plus, setPlus] = useState({ top: 0, offset: 0, line: 0 });
  const root = useRef<HTMLFieldSetElement>(null);
  const current = useRef(content);
  const selection = useRef<MarkdownSelection>({ start: 0, end: 0 });
  const undo = useRef<Revision[]>([]);
  const redo = useRef<Revision[]>([]);
  const lastTyping = useRef(0);
  const appliedFocus = useRef("");
  const rightSelection = useRef<MarkdownSelection | null>(null);
  useEffect(() => {
    if (current.current !== content) {
      current.current = content;
      undo.current = [];
      redo.current = [];
      setRequest(null);
      setNotice("The note was updated outside this editor. Local undo history was reset.");
    }
  }, [content]);
  useEffect(() => {
    onMenuOpen(Boolean(request));
    return () => onMenuOpen(false);
  }, [request, onMenuOpen]);
  const focusAt = (range: MarkdownSelection) => {
    selection.current = range;
    setFocus((previous) => ({ ...range, version: previous.version + 1 }));
  };
  useLayoutEffect(() => {
    if (mode !== "code") {
      appliedFocus.current = "";
      return;
    }
    if (!focus.version || request) return;
    const key = `${mode}:${focus.version}`;
    if (appliedFocus.current === key) return;
    appliedFocus.current = key;
    sourceRef.current?.focus();
    const source = sourceRef.current?.dataset.mdSource ?? "";
    sourceRef.current?.setSelectionRange(
      markdownDisplayPosition(source, focus.start),
      markdownDisplayPosition(source, focus.end),
    );
  }, [focus, mode, request, sourceRef]);
  const change = (next: string, range?: MarkdownSelection, command = false) => {
    if (disabled) return;
    if (next !== current.current) {
      const now = Date.now();
      if (command || now - lastTyping.current > 650 || !undo.current.length) {
        undo.current.push({ content: current.current, selection: { ...selection.current } });
        if (undo.current.length > 80) undo.current.shift();
      }
      lastTyping.current = command ? 0 : now;
      redo.current = [];
      current.current = next;
      onChange(next);
    }
    if (range) focusAt(range);
  };
  const history = (direction: "undo" | "redo") => {
    const from = direction === "undo" ? undo.current : redo.current;
    const to = direction === "undo" ? redo.current : undo.current;
    const revision = from.pop();
    if (!revision || disabled) return;
    to.push({ content: current.current, selection: { ...selection.current } });
    current.current = revision.content;
    lastTyping.current = 0;
    onChange(revision.content);
    focusAt(revision.selection);
  };
  const open = (
    entry: CommandRequest["entry"],
    range: MarkdownSelection,
    point: { left: number; top: number },
    literalSlash = false,
  ) => {
    if (disabled) return;
    selection.current = range;
    lastTyping.current = 0;
    setRequest({
      entry,
      ...range,
      ...point,
      content: current.current,
      literalSlash,
      timestamp: Date.now(),
    });
  };
  const close = (query: string, restoreLiteral: boolean) => {
    if (!request) return;
    setRequest(null);
    if (request.content !== current.current) return;
    if (restoreLiteral) {
      const text = `/${query}`;
      change(
        current.current.slice(0, request.start) + text + current.current.slice(request.end),
        { start: request.start + text.length, end: request.start + text.length },
        true,
      );
    } else focusAt(request);
  };
  const actionAvailable = (id: string) =>
    [
      "undo",
      "redo",
      "copy-markdown",
      "copy-text",
      "paste-text",
      "switch-mode",
      "word-count",
      "go-to-line",
    ].includes(id) || availableActions.includes(id);
  const run = async (command: MarkdownCommand, values: Record<string, string>) => {
    if (!request || request.content !== current.current)
      throw new Error("The note changed. Open commands again at the new location.");
    if (command.kind === "action") {
      const source =
        request.content.slice(request.start, request.end) ||
        request.content.slice(
          request.start === 0 ? 0 : request.content.lastIndexOf("\n", request.start - 1) + 1,
          request.content.indexOf("\n", request.end) < 0
            ? undefined
            : request.content.indexOf("\n", request.end),
        );
      if (command.id === "copy-markdown" || command.id === "copy-text") {
        focusAt(request);
        await navigator.clipboard.writeText(
          command.id === "copy-text"
            ? source
                .replace(/^\s*(?:#{1,6}\s|>\s|[-*]\s(?:\[[ xX-]\]\s)?)/gm, "")
                .replace(/\*\*|~~/g, "")
            : source,
        );
      } else if (command.id === "paste-text") {
        const pasted = await navigator.clipboard.readText();
        if (current.current !== request.content)
          throw new Error("The note changed while reading the clipboard.");
        change(
          current.current.slice(0, request.start) + pasted + current.current.slice(request.end),
          { start: request.start + pasted.length, end: request.start + pasted.length },
          true,
        );
      } else if (command.id === "undo" || command.id === "redo") history(command.id);
      else if (command.id === "switch-mode") {
        focusAt(request);
        onSwitchMode(mode === "view" ? "code" : "view");
      } else if (command.id === "word-count") {
        focusAt(request);
        const scope = request.start === request.end ? request.content : source;
        setNotice(
          `${scope.trim() ? scope.trim().split(/\s+/).length : 0} words · ${scope.length} characters · ${Math.ceil(scope.trim().split(/\s+/).length / 220)} min read`,
        );
      } else if (command.id === "go-to-line") {
        const line = Math.max(1, Number(values.line) || 1);
        const offset = request.content
          .split("\n")
          .slice(0, line - 1)
          .reduce((sum, value) => sum + value.length + 1, 0);
        focusAt({
          start: Math.min(offset, request.content.length),
          end: Math.min(offset, request.content.length),
        });
        onSwitchMode("code");
      } else onAction(command.id);
      setRequest(null);
      return;
    }
    const result = executeMarkdownCommand(command.id, request, values);
    setRequest(null);
    change(result.content, result, true);
    if (
      mode === "view" &&
      command.kind === "select" &&
      result.content.slice(result.start, result.end).includes("\n")
    )
      onSwitchMode("code");
  };

  return (
    <fieldset
      aria-label="Markdown editor"
      ref={root}
      className="ws-command-editor"
      onSelectCapture={(event) => {
        if (request || !(event.target instanceof HTMLTextAreaElement)) return;
        selection.current = textareaMarkdownSelection(event.target);
        if (mode === "code") {
          const caret = markdownCaretRect(event.target);
          const bounds = event.target.getBoundingClientRect();
          const offset =
            selection.current.start === 0
              ? 0
              : current.current.lastIndexOf("\n", selection.current.start - 1) + 1;
          setPlus({
            top: Math.max(0, caret.top - bounds.top),
            offset,
            line: current.current.slice(0, offset).split("\n").length - 1,
          });
        }
      }}
      onPointerDownCapture={(event) => {
        if (event.button === 2 && event.target instanceof HTMLTextAreaElement)
          rightSelection.current =
            event.target.selectionStart !== event.target.selectionEnd
              ? textareaMarkdownSelection(event.target)
              : null;
      }}
      onContextMenu={(event) => {
        if (request || disabled) return;
        const target = event.target;
        if (!(target instanceof HTMLTextAreaElement)) return;
        event.preventDefault();
        event.stopPropagation();
        const range = rightSelection.current ?? textareaMarkdownSelection(target);
        rightSelection.current = null;
        open("context", range, { left: event.clientX, top: event.clientY });
      }}
      onKeyDownCapture={(event) => {
        if (
          request ||
          disabled ||
          event.nativeEvent.isComposing ||
          !(event.target instanceof HTMLTextAreaElement)
        )
          return;
        const target = event.target;
        if (
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          ["z", "y"].includes(event.key.toLowerCase())
        ) {
          event.preventDefault();
          event.stopPropagation();
          history(event.shiftKey || event.key.toLowerCase() === "y" ? "redo" : "undo");
          return;
        }
        if (event.key !== "/" || event.altKey) return;
        const range = textareaMarkdownSelection(target);
        if (
          !(event.ctrlKey || event.metaKey) &&
          !markdownSlashAllowed(current.current, range.start)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        const rect = markdownCaretRect(target);
        open(
          "slash",
          range,
          { left: rect.left, top: rect.bottom },
          !(event.ctrlKey || event.metaKey),
        );
      }}
    >
      {mode === "code" ? (
        <div className="ws-code-editor-shell">
          <textarea
            ref={sourceRef}
            className="ws-source ws-page-input"
            data-md-start="0"
            data-md-source={content}
            aria-label="Edit Markdown source"
            placeholder="Continue your thought…"
            value={content}
            disabled={disabled}
            spellCheck
            onChange={(event) => change(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "ArrowUp" &&
                !event.altKey &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey &&
                event.currentTarget.selectionStart === event.currentTarget.selectionEnd &&
                event.currentTarget.selectionStart <=
                  (content.indexOf("\n") < 0 ? content.length : content.indexOf("\n"))
              ) {
                event.preventDefault();
                onTitleFocus(event.currentTarget.selectionStart);
              }
            }}
            onPointerDown={(event) => {
              if (event.button !== 0 || disabled) return;
              const input = event.currentTarget;
              const lineHeight = Number.parseFloat(getComputedStyle(input).lineHeight);
              if (!Number.isFinite(lineHeight) || lineHeight <= 0) return;
              // Only extend below actual content; wrapping must not be interpreted as missing source rows.
              const last = markdownCaretRect(input, input.value.length);
              if (event.clientY <= last.bottom) return;
              const extra = Math.floor((event.clientY - last.bottom) / lineHeight) + 1;
              const expanded = extendTextToLine(content, content.split("\n").length - 1 + extra);
              if (!expanded) return;
              event.preventDefault();
              change(expanded.content, { start: expanded.cursor, end: expanded.cursor }, true);
            }}
          />
          <div className="ws-insert-toolbar" style={{ top: plus.top }}>
            <button
              type="button"
              aria-label={`Insert block at row ${plus.line + 1}`}
              aria-expanded={request?.entry === "plus"}
              disabled={disabled}
              data-action-popover="none"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                open(
                  "plus",
                  { start: plus.offset, end: plus.offset },
                  { left: rect.right, top: rect.top },
                );
              }}
            >
              <Icon name="plus" />
              <span className="ws-insert-label">Insert block</span>
            </button>
          </div>
        </div>
      ) : (
        <WorkspaceMarkdownEditor
          content={content}
          onChange={(next) => change(next)}
          onEmbed={onEmbed}
          disabled={disabled}
          commandSelection={focus.version ? focus : undefined}
          onInsertBlock={(offset, point) => open("plus", { start: offset, end: offset }, point)}
        />
      )}
      {notice && (
        <div className="ws-command-notice" role="status">
          {notice}
          <button type="button" aria-label="Dismiss command result" onClick={() => setNotice("")}>
            ×
          </button>
        </div>
      )}
      {request && (
        <MarkdownCommandBar
          request={request}
          mode={mode}
          onClose={close}
          onRun={run}
          actionAvailable={actionAvailable}
        />
      )}
    </fieldset>
  );
}
