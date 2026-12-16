import {
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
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
import { applyTextareaEdit, markdownMatches } from "./markdown-source-edit";
import { WorkspaceMarkdownEditor } from "./workspace-markdown-editor";
import type { parseWorkspaceMarkdown } from "./workspace-markdown-syntax";
import { WorkspaceTaskSourcePreview } from "./workspace-task-source-preview";

interface Revision {
  content: string;
  selection: MarkdownSelection;
}

export interface MarkdownDocumentEdit {
  selection: MarkdownSelection;
  content?: string;
}

export function WorkspaceCommandEditor({
  content,
  onChange,
  mode,
  onSwitchMode,
  onEmbed,
  onLink,
  renderAsset,
  viewStart = 0,
  hiddenViewLines,
  hiddenSourceRange,
  preparedSyntax,
  documentEdit,
  findRequest = 0,
  disabled,
  sourceRef,
  onTitleFocus,
  onMenuOpen,
  onAction,
  availableActions = [],
  toolbar,
  continuousSource = false,
}: {
  content: string;
  onChange: (content: string) => void;
  mode: "view" | "code";
  onSwitchMode: (mode: "view" | "code") => void;
  onEmbed?: (target: string) => ReactNode;
  onLink?: (target: string) => void;
  renderAsset?: (target: string, alt: string) => ReactNode;
  viewStart?: number;
  hiddenViewLines?: ReadonlySet<number>;
  hiddenSourceRange?: MarkdownSelection;
  preparedSyntax?: ReturnType<typeof parseWorkspaceMarkdown>;
  documentEdit?: MarkdownDocumentEdit;
  findRequest?: number;
  disabled: boolean;
  sourceRef: RefObject<HTMLTextAreaElement | null>;
  onTitleFocus?: (column: number) => void;
  onMenuOpen: (open: boolean) => void;
  onAction: (id: string) => void;
  availableActions?: string[];
  continuousSource?: boolean;
  toolbar?: (actions: {
    format: (id: string) => void;
    insertBlock: (text: string) => void;
  }) => ReactNode;
}) {
  const [request, setRequest] = useState<CommandRequest | null>(null);
  const [focus, setFocus] = useState({ start: 0, end: 0, version: 0 });
  const viewSelection = useMemo(
    () =>
      focus.version
        ? {
            start: Math.max(0, focus.start - viewStart),
            end: Math.max(0, focus.end - viewStart),
            version: focus.version,
          }
        : undefined,
    [focus, viewStart],
  );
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
  const previousMode = useRef(mode);
  const modeSelection = useRef<MarkdownSelection | null>(null);
  const appliedDocumentEdit = useRef<MarkdownDocumentEdit | undefined>(undefined);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [searchIndex, setSearchIndex] = useState(-1);
  const searchInput = useRef<HTMLInputElement>(null);
  const relativeSelection = (target: HTMLTextAreaElement) => {
    const range = textareaMarkdownSelection(target);
    const offset = mode === "view" ? viewStart : 0;
    return { start: range.start + offset, end: range.end + offset };
  };
  const matches = searchOpen ? markdownMatches(content, query) : [];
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
    const textarea = sourceRef.current;
    if (!textarea) return;
    textarea.focus();
    const source = textarea.dataset.mdSource ?? "";
    textarea.setSelectionRange(
      markdownDisplayPosition(source, focus.start),
      markdownDisplayPosition(source, focus.end),
    );
    const caret = markdownCaretRect(textarea);
    const viewport = textarea.getBoundingClientRect();
    if (caret.top < viewport.top) textarea.scrollTop -= viewport.top - caret.top;
    else if (caret.bottom > viewport.bottom) textarea.scrollTop += caret.bottom - viewport.bottom;
  }, [focus, mode, request, sourceRef]);
  useLayoutEffect(() => {
    if (previousMode.current === mode) return;
    previousMode.current = mode;
    const range = modeSelection.current ?? selection.current;
    modeSelection.current = null;
    selection.current = range;
    setFocus((previous) => ({ ...range, version: previous.version + 1 }));
  }, [mode]);
  useEffect(() => {
    if (findRequest) {
      setSearchOpen(true);
      searchInput.current?.focus();
    }
  }, [findRequest]);
  useEffect(() => {
    if (searchOpen) searchInput.current?.focus();
  }, [searchOpen]);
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
  const applyDocumentEdit = useEffectEvent((edit: MarkdownDocumentEdit) => {
    if (edit.content === undefined) focusAt(edit.selection);
    else change(edit.content, edit.selection, true);
  });
  useEffect(() => {
    if (!documentEdit || documentEdit === appliedDocumentEdit.current) return;
    appliedDocumentEdit.current = documentEdit;
    applyDocumentEdit(documentEdit);
  }, [documentEdit]);
  const selectMatch = (index: number) => {
    const match = matches[index];
    if (!match) return;
    setSearchIndex(index);
    const hidden =
      hiddenSourceRange &&
      match.start < hiddenSourceRange.end &&
      match.end > hiddenSourceRange.start;
    if (mode === "view" && (match.start < viewStart || hidden)) onSwitchMode("code");
    focusAt(match);
  };
  const replaceMatch = (all: boolean) => {
    const selected = matches[searchIndex] ?? matches[0];
    if (!selected) return;
    if (all) {
      let cursor = 0;
      const parts = matches.map((match) => {
        const prefix = content.slice(cursor, match.start);
        cursor = match.end;
        return prefix + replacement;
      });
      change(parts.join("") + content.slice(cursor), undefined, true);
      setSearchIndex(-1);
    } else {
      const end = selected.start + replacement.length;
      change(
        content.slice(0, selected.start) + replacement + content.slice(selected.end),
        { start: selected.start, end },
        true,
      );
      setSearchIndex(-1);
    }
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
      "find-replace",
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
      } else if (command.id === "find-replace") {
        setSearchOpen(true);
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

  const toolbarSelection = () =>
    mode === "code" && sourceRef.current ? relativeSelection(sourceRef.current) : selection.current;

  return (
    <fieldset
      aria-label="Markdown editor"
      ref={root}
      className="ws-command-editor"
      onSelectCapture={(event) => {
        if (request || !(event.target instanceof HTMLTextAreaElement)) return;
        selection.current = relativeSelection(event.target);
        if (mode === "code" && !continuousSource) {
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
              ? relativeSelection(event.target)
              : null;
      }}
      onContextMenu={(event) => {
        if (request || disabled) return;
        const target = event.target;
        if (!(target instanceof HTMLTextAreaElement)) return;
        event.preventDefault();
        event.stopPropagation();
        const range = rightSelection.current ?? relativeSelection(target);
        rightSelection.current = null;
        open("context", range, { left: event.clientX, top: event.clientY });
      }}
      onKeyDownCapture={(event) => {
        if (
          !disabled &&
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          ["f", "h"].includes(event.key.toLowerCase())
        ) {
          event.preventDefault();
          event.stopPropagation();
          setSearchOpen(true);
          searchInput.current?.focus();
          return;
        }
        if (event.key === "Escape" && searchOpen) {
          event.stopPropagation();
          setSearchOpen(false);
          focusAt(selection.current);
          return;
        }
        if (
          request ||
          disabled ||
          event.nativeEvent.isComposing ||
          !(event.target instanceof HTMLTextAreaElement)
        )
          return;
        if (continuousSource && mode === "view" &&
            (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
            event.key.toLowerCase() === "a") {
          event.preventDefault();
          event.stopPropagation();
          modeSelection.current = { start: 0, end: current.current.length };
          onSwitchMode("code");
          return;
        }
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
        const range = relativeSelection(target);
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
      {toolbar?.({
        format: (id) => {
          const result = executeMarkdownCommand(
            id,
            { ...toolbarSelection(), content: current.current, entry: "toolbar" },
            {},
          );
          change(result.content, result, true);
        },
        insertBlock: (text) => {
          const body = current.current;
          const index = Math.max(0, Math.min(body.length, toolbarSelection().end));
          const endOfLine = body.indexOf("\n", index);
          const end = endOfLine < 0 ? body.length : endOfLine;
          const separator = body.slice(0, end).trim() ? "\n\n" : "";
          const inserted = separator + text;
          const cursor = end + inserted.length;
          change(body.slice(0, end) + inserted + body.slice(end), { start: cursor, end: cursor }, true);
        },
      })}
      {searchOpen && (
        <form
          className="ws-find-panel"
          aria-label="Find and Replace"
          onSubmit={(event) => {
            event.preventDefault();
            if (matches.length > 0) selectMatch((searchIndex + 1) % matches.length);
          }}
        >
          <input
            ref={searchInput}
            type="search"
            aria-label="Find in document"
            placeholder="Find"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSearchIndex(-1);
            }}
          />
          <span role="status">
            {matches.length ? `${Math.max(0, searchIndex + 1)} / ${matches.length}` : "No matches"}
          </span>
          <button type="submit" disabled={!matches.length}>
            Next
          </button>
          <input
            aria-label="Replacement text"
            placeholder="Replace with…"
            value={replacement}
            onChange={(event) => setReplacement(event.target.value)}
          />
          <button
            type="button"
            disabled={disabled || !matches.length}
            onClick={() => replaceMatch(false)}
          >
            Replace
          </button>
          <button
            type="button"
            disabled={disabled || !matches.length}
            onClick={() => replaceMatch(true)}
          >
            Replace all
          </button>
          <button
            type="button"
            aria-label="Close find and replace"
            onClick={() => setSearchOpen(false)}
          >
            <Icon name="close" />
          </button>
        </form>
      )}
      {mode === "code" ? (
        <div className="ws-code-editor-shell" data-continuous={continuousSource || undefined}>
          <textarea
            ref={sourceRef}
            className="ws-source ws-page-input"
            data-md-start="0"
            data-md-source={content}
            aria-label={continuousSource ? "Write notes" : "Edit Markdown source"}
            data-action-popover={continuousSource ? "none" : undefined}
            placeholder={continuousSource ? "Write a note…" : "Continue your thought…"}
            value={content}
            disabled={disabled}
            spellCheck
            onChange={(event) => {
              const inputType =
                event.nativeEvent instanceof InputEvent ? event.nativeEvent.inputType : "";
              const historyBoundary =
                continuousSource &&
                (inputType === "deleteByCut" || inputType === "insertFromPaste");
              change(applyTextareaEdit(content, event.target.value), undefined, historyBoundary);
            }}
            onDragStart={() => {
              if (continuousSource) lastTyping.current = 0;
            }}
            onDrop={(event) => {
              if (continuousSource && event.dataTransfer.types.includes("text/plain"))
                lastTyping.current = 0;
            }}
            onKeyDown={(event) => {
              if (
                onTitleFocus &&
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
              if (continuousSource || event.button !== 0 || disabled) return;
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
          {continuousSource && !disabled && (
            <WorkspaceTaskSourcePreview
              content={content}
              sourceRef={sourceRef}
              onChange={(next, range) => change(next, range, true)}
            />
          )}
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
          content={content.slice(viewStart)}
          hiddenViewLines={hiddenViewLines}
          preparedSyntax={preparedSyntax}
          preserveWhitespace={continuousSource}
          onChange={(next) => change(content.slice(0, viewStart) + next)}
          onEmbed={onEmbed}
          onLink={onLink}
          renderAsset={renderAsset}
          disabled={disabled}
          commandSelection={viewSelection}
          onInsertBlock={(offset, point) => {
            const position = offset + viewStart;
            open("plus", { start: position, end: position }, point);
          }}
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
