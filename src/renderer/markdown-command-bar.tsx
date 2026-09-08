import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./icon";
import {
  MARKDOWN_COMMANDS,
  type MarkdownCommand,
  searchMarkdownCommands,
} from "./markdown-commands";
import { WorkspaceMarkdown } from "./workspace-markdown";
import "./markdown-commands.css";
import { executeMarkdownCommand } from "./markdown-command-operation";

export type CommandEntry = "slash" | "plus" | "context";
export interface CommandRequest {
  timestamp?: number;
  entry: CommandEntry;
  content: string;
  start: number;
  end: number;
  left: number;
  top: number;
  literalSlash?: boolean;
}

function readPreference(key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string").slice(0, 30)
      : [];
  } catch {
    return [];
  }
}

function changedPart(before: string, after: string) {
  let first = 0;
  while (first < before.length && first < after.length && before[first] === after[first]) first++;
  let last = 0;
  while (
    last < before.length - first &&
    last < after.length - first &&
    before[before.length - 1 - last] === after[after.length - 1 - last]
  )
    last++;
  const lineStart = after.lastIndexOf("\n", Math.max(0, first - 1)) + 1;
  const nextLine = after.indexOf("\n", after.length - last);
  return after.slice(lineStart, nextLine < 0 ? after.length : nextLine).slice(0, 4000);
}

export function MarkdownCommandBar({
  request,
  mode,
  onClose,
  onRun,
  actionAvailable,
}: {
  request: CommandRequest;
  mode: "view" | "code";
  onClose: (query: string, restoreLiteral: boolean) => void;
  onRun: (command: MarkdownCommand, values: Record<string, string>) => Promise<void> | void;
  actionAvailable: (id: string) => boolean;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("Suggested");
  const [selectedId, setSelectedId] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [pins, setPins] = useState(() => readPreference("coach.commands.pins.v1"));
  const [recents] = useState(() => readPreference("coach.commands.recent.v1"));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const uid = useId();
  const matches = searchMarkdownCommands(
    query,
    request.entry,
    request.content,
    request.start,
    request.end,
  ).filter(
    (command) =>
      query ||
      category === "Suggested" ||
      category === "All" ||
      (category === "Pinned"
        ? pins.includes(command.id)
        : category === "Recent"
          ? recents.includes(command.id)
          : command.category === category),
  );
  if (!query && category === "Suggested")
    matches.sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)));
  const selected = matches.find((command) => command.id === selectedId) ?? matches[0];
  const defaults = Object.fromEntries(
    (selected?.fields ?? []).map((field) => [field.key, field.value ?? ""]),
  );
  const dimensions = /\btable\s+(\d+)\s*[x×]\s*(\d+)/i.exec(query);
  const parameters: Record<string, string> = {
    ...defaults,
    ...(selected?.id === "table" && dimensions
      ? { rows: dimensions[1] ?? "3", columns: dimensions[2] ?? "3" }
      : {}),
    ...values,
  };
  const unavailable =
    selected?.unavailable ||
    (selected?.kind === "action" && !actionAvailable(selected.id)
      ? "This action is not connected to this editor yet."
      : "");
  let sample = "";
  let previewError = "";
  if (selected && !unavailable && selected.kind !== "action") {
    try {
      const result = executeMarkdownCommand(selected.id, request, parameters);
      sample =
        result.content === request.content
          ? result.content.slice(result.start, result.end)
          : changedPart(request.content, result.content);
    } catch (cause) {
      previewError = cause instanceof Error ? cause.message : "Check the command options.";
    }
  }
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    element.showPopover();
    const position = () => {
      const bounds = element.getBoundingClientRect();
      const width = window.innerWidth;
      const height = window.innerHeight;
      element.style.left = `${Math.max(8, Math.min(request.left, width - bounds.width - 8))}px`;
      element.style.top = `${Math.max(8, Math.min(request.top + 6, height - bounds.height - 8))}px`;
    };
    position();
    const resize = new ResizeObserver(position);
    resize.observe(element);
    window.addEventListener("resize", position);
    search.current?.focus();
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", position);
    };
  }, [request]);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target))
        onClose(query, Boolean(request.literalSlash));
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [query, request.literalSlash, onClose]);
  useEffect(() => {
    if (selected?.id)
      document.getElementById(`${uid}-${selected.id}`)?.scrollIntoView({ block: "nearest" });
  }, [selected?.id, uid]);

  const run = async () => {
    if (!selected || unavailable || previewError || busy) return;
    setBusy(true);
    setError("");
    try {
      await onRun(selected, parameters);
      try {
        localStorage.setItem(
          "coach.commands.recent.v1",
          JSON.stringify([selected.id, ...recents.filter((id) => id !== selected.id)].slice(0, 12)),
        );
      } catch {
        /* Session commands still work. */
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The command could not be applied.");
    } finally {
      setBusy(false);
    }
  };
  const choose = (id: string) => {
    setSelectedId(id);
    setValues({});
    setError("");
  };
  return (
    <div
      className="ws-command-palette"
      popover="manual"
      ref={panel}
      role="dialog"
      aria-label="Markdown commands"
      data-action-popover="none"
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose(query, Boolean(request.literalSlash));
        }
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          void run();
        }
      }}
    >
      <div className="ws-command-search">
        <span aria-hidden="true">/</span>
        <input
          ref={search}
          aria-label="Search commands"
          placeholder="Search commands…"
          value={query}
          role="combobox"
          aria-expanded="true"
          aria-controls={`${uid}-results`}
          aria-activedescendant={selected ? `${uid}-${selected.id}` : undefined}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelectedId("");
            setValues({});
            setError("");
          }}
          onKeyDown={(event) => {
            if (!["ArrowDown", "ArrowUp"].includes(event.key) || !matches.length) return;
            event.preventDefault();
            const index = matches.findIndex((command) => command.id === selected?.id);
            choose(
              matches[
                (index + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length
              ]?.id ?? "",
            );
          }}
        />
        <button
          type="button"
          aria-label="Close commands"
          onClick={() => onClose(query, Boolean(request.literalSlash))}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="ws-command-categories">
        <label>
          Show{" "}
          <select
            aria-label="Command category"
            value={category}
            onChange={(event) => {
              setCategory(event.target.value);
              setQuery("");
              choose("");
            }}
          >
            {[
              "Suggested",
              "All",
              "Pinned",
              "Recent",
              ...new Set(MARKDOWN_COMMANDS.map((command) => command.category)),
            ].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <span>
          {request.entry === "plus"
            ? "Insert here"
            : request.start !== request.end
              ? "Selected content"
              : "At cursor"}{" "}
          · {mode === "view" ? "View" : "Code"}
        </span>
      </div>
      <div className="ws-command-body">
        <div
          className="ws-command-results"
          role="listbox"
          id={`${uid}-results`}
          aria-label="Commands"
        >
          {matches.map((command) => (
            <button
              type="button"
              role="option"
              id={`${uid}-${command.id}`}
              key={command.id}
              aria-selected={selected?.id === command.id}
              onClick={() => choose(command.id)}
              onDoubleClick={() => {
                if (selected?.id === command.id) void run();
              }}
            >
              <span>
                {command.title}
                {pins.includes(command.id) ? " ★" : ""}
              </span>
              <small>
                {command.unavailable ? "Requires additional support" : command.description}
              </small>
            </button>
          ))}
          {!matches.length && <p>No matching commands.</p>}
        </div>
        <div className="ws-command-preview">
          {selected && (
            <>
              <div className="ws-command-heading">
                <strong>{selected.title}</strong>
                <button
                  type="button"
                  aria-label={pins.includes(selected.id) ? "Unpin command" : "Pin command"}
                  aria-pressed={pins.includes(selected.id)}
                  onClick={() => {
                    const next = pins.includes(selected.id)
                      ? pins.filter((id) => id !== selected.id)
                      : [...pins, selected.id];
                    setPins(next);
                    try {
                      localStorage.setItem("coach.commands.pins.v1", JSON.stringify(next));
                    } catch {
                      /* Pins remain available in this menu. */
                    }
                  }}
                >
                  {pins.includes(selected.id) ? "★" : "☆"}
                </button>
              </div>
              <p>{selected.description}</p>
              {selected.fields?.map((field) => (
                <label
                  htmlFor={`${uid}-field-${field.key}`}
                  className="ws-command-field"
                  key={`${selected.id}-${field.key}`}
                >
                  {field.label}
                  {field.type === "select" ? (
                    <select
                      id={`${uid}-field-${field.key}`}
                      value={parameters[field.key]}
                      onChange={(event) =>
                        setValues((previous) => ({ ...previous, [field.key]: event.target.value }))
                      }
                    >
                      {field.options?.map((option) => (
                        <option key={option}>{option}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={`${uid}-field-${field.key}`}
                      type={field.type}
                      value={parameters[field.key]}
                      onChange={(event) =>
                        setValues((previous) => ({ ...previous, [field.key]: event.target.value }))
                      }
                    />
                  )}
                </label>
              ))}
              {unavailable ? (
                <p className="ws-command-unavailable">{unavailable}</p>
              ) : selected.kind === "action" ? (
                <p className="ws-command-meta">Editor action</p>
              ) : (
                <div className="ws-command-sample">
                  {mode === "code" ? (
                    <pre>{sample || "Removes the selected content."}</pre>
                  ) : sample ? (
                    <WorkspaceMarkdown content={sample} onLink={() => undefined} />
                  ) : (
                    <p>Removes the selected content.</p>
                  )}
                </div>
              )}
              {(error || previewError) && <p role="alert">{error || previewError}</p>}
            </>
          )}
        </div>
      </div>
      <footer>
        <span>↑ ↓ Choose · Enter apply · Esc dismiss</span>
        <button
          className="ws-command-apply"
          type="button"
          disabled={!selected || Boolean(unavailable || previewError || busy)}
          onClick={() => void run()}
        >
          {busy
            ? "Applying…"
            : selected?.kind === "insert"
              ? "Insert"
              : selected?.kind === "select"
                ? "Select"
                : "Apply"}
        </button>
      </footer>
    </div>
  );
}
