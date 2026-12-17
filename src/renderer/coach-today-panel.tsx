import {
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  type CoachEntryType,
  type CoachTask,
  inboxItems,
  shortDayLabel,
} from "../shared/coach-tracker";
import {
  isChecklistEntry,
  reorderSidebarRows,
  sidebarRowOrder,
  stepTodayRank,
  todayEntries,
  todayRanks,
  type TodayEntry,
  toggleTodayCompletion,
} from "../shared/coach-today-list";
import { type CoachStore, localClock } from "./coach-tracker-store";
import {
  chooseTodayPosition,
  DEFAULT_TODAY_PLACEMENT,
  DESKTOP_TODAY_POSITIONS,
  inboxCapture,
  menuIndexAfterKey,
  NARROW_TODAY_POSITIONS,
  parseTodayPlacement,
  serializeTodayPlacement,
  TODAY_PLACEMENT_STORAGE_KEY,
  type TodayPlacementPreference,
  type TodayPosition,
  todayPositionLabel,
} from "./coach-views-model";
import { Icon, type IconName } from "./icon";
import { isDayKey } from "./today-model";

/** Below this width the rail folds into a one-line strip above the page. */
export const COMPACT_TODAY_QUERY = "(max-width: 900px)";

function subscribe(query: string) {
  return (listener: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  };
}

export function useCompactToday(): boolean {
  return useSyncExternalStore(
    subscribe(COMPACT_TODAY_QUERY),
    () => window.matchMedia(COMPACT_TODAY_QUERY).matches,
    () => false,
  );
}

/** The saved Today position: Hidden/Left/Right on wide windows, Hidden/Top/Bottom on narrow ones. */
export function useTodayPlacement() {
  const [preference, setPreference] = useState<TodayPlacementPreference>(() => {
    try {
      return parseTodayPlacement(localStorage.getItem(TODAY_PLACEMENT_STORAGE_KEY));
    } catch {
      return { ...DEFAULT_TODAY_PLACEMENT };
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(TODAY_PLACEMENT_STORAGE_KEY, serializeTodayPlacement(preference));
    } catch {
      // Placement persistence is optional.
    }
  }, [preference]);
  const choose = useCallback(
    (narrow: boolean, position: TodayPosition) =>
      setPreference((current) => chooseTodayPosition(current, narrow, position)),
    [],
  );
  return { preference, choose };
}

export const TODAY_POSITION_ICON: Record<TodayPosition, IconName> = {
  hidden: "square-dashed",
  left: "panel-left",
  right: "panel-right",
  top: "panel-top",
  bottom: "panel-bottom",
};

/**
 * Where Today sits, as one icon in Coach's chrome. The icon itself draws the current edge (a
 * dashed square when hidden). It stays visible when Today is hidden, in Coach, Browser and Files.
 */
export function TodayPositionControl({
  narrow,
  position,
  onChoose,
  onOpenChange,
}: {
  narrow: boolean;
  position: TodayPosition;
  onChoose: (position: TodayPosition) => void;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpenState] = useState(false);
  const [menuAt, setMenuAt] = useState<{ top: number; left: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const choices = narrow ? NARROW_TODAY_POSITIONS : DESKTOP_TODAY_POSITIONS;
  const label = todayPositionLabel(position);
  const openChange = useRef(onOpenChange);
  openChange.current = onOpenChange;

  /**
   * The menu is fixed to the window, under its trigger, so a scrolling tab row or title bar never
   * clips it. It keeps inside the window on narrow screens.
   */
  const place = useCallback(() => {
    const bounds = trigger.current?.getBoundingClientRect();
    if (!bounds) return;
    const width = 176;
    // Open towards the middle of the window: from the trigger's left edge when it sits on the
    // left (Browser, Files), from its right edge when it sits on the right (Coach's title bar).
    const preferred = bounds.left < window.innerWidth / 2 ? bounds.left : bounds.right - width;
    setMenuAt({
      top: Math.round(bounds.bottom + 5),
      left: Math.round(Math.max(8, Math.min(preferred, window.innerWidth - width - 8))),
    });
  }, []);

  const setOpen = useCallback(
    (value: boolean) => {
      if (value) place();
      setOpenState(value);
      openChange.current?.(value);
    },
    [place],
  );

  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, place]);

  const focusItem = (index: number) =>
    window.requestAnimationFrame(() => items.current[index]?.focus());

  // The list changes between desktop and narrow choices: close it when the width crosses over.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of layout closes it.
  useEffect(() => {
    if (!open) return;
    const hadFocus = root.current?.contains(document.activeElement);
    setOpen(false);
    if (hadFocus) trigger.current?.focus();
  }, [narrow]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [open, setOpen]);

  useEffect(() => () => openChange.current?.(false), []);

  const checkedIndex = Math.max(0, choices.indexOf(position as never));
  const pick = (choice: TodayPosition) => {
    onChoose(choice);
    setOpen(false);
    // Focus after the new label renders, so its hover help never names the old position.
    window.requestAnimationFrame(() => trigger.current?.focus());
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: keyboard handling for the menu and its trigger.
    <div
      ref={root}
      className="today-position-control"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
          return;
        }
        if (event.key === "Tab" && open) {
          setOpen(false);
          return;
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        if (!open) {
          setOpen(true);
          focusItem(event.key === "ArrowUp" || event.key === "End" ? choices.length - 1 : 0);
          return;
        }
        const current = items.current.indexOf(document.activeElement as HTMLButtonElement);
        const next = menuIndexAfterKey(event.key, current, choices.length);
        if (next !== null) focusItem(next);
      }}
      onBlur={(event) => {
        if (open && event.relatedTarget && !root.current?.contains(event.relatedTarget as Node))
          setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="today-position-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Today position, ${label}`}
        title={`Today position · ${label}`}
        data-action-description={`Where Today sits: ${label}`}
        data-position={position}
        onClick={() => {
          if (open) setOpen(false);
          else {
            setOpen(true);
            focusItem(checkedIndex);
          }
        }}
      >
        <Icon name={TODAY_POSITION_ICON[position]} className="today-position-icon" />
        <Icon name="chevron-down" className="today-position-caret" />
      </button>
      {open && (
        <div
          id={menuId}
          className="today-position-menu"
          role="menu"
          aria-label={narrow ? "Today position, narrow window" : "Today position"}
          data-action-popover="none"
          style={menuAt ? { top: menuAt.top, left: menuAt.left } : undefined}
        >
          <span className="today-position-title" aria-hidden="true">
            Today position
          </span>
          {choices.map((choice, index) => (
            <button
              type="button"
              key={choice}
              ref={(element) => {
                items.current[index] = element;
              }}
              role="menuitemradio"
              aria-checked={choice === position}
              data-action-popover="none"
              tabIndex={-1}
              onClick={() => pick(choice)}
            >
              <Icon name={TODAY_POSITION_ICON[choice]} />
              <span>{todayPositionLabel(choice)}</span>
              {choice === position && <Icon name="check" className="today-position-check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export interface TodayTool {
  label: string;
  icon: IconName;
  onOpen: () => void;
}

const inboxDrafts = new Map<string, string>();

export interface CoachTodayProps {
  desktopId: string;
  store: CoachStore;
  connected: boolean;
  activeTaskId: string | null;
  onOpenTask: (id: string) => void;
  activeEventId?: string;
  onOpenEvent: (id: string) => void;
}

/** "From Friday · step 1 of 3" */
export function taskSummary(item: CoachTask, today: string, showTiming = true): string {
  const doneSteps = item.steps.filter((step) => step.doneAt).length;
  return [
    showTiming &&
      (item.date < today
        ? `From ${shortDayLabel(item.date).split(",")[0]}`
        : item.date > today
          ? [shortDayLabel(item.date), item.time].filter(Boolean).join(" · ")
          : item.time),
    item.doneAt
      ? item.outcome || "Done"
      : item.steps.length
        ? `step ${Math.min(doneSteps + 1, item.steps.length)} of ${item.steps.length}`
        : "",
    item.project,
  ]
    .filter(Boolean)
    .join(" · ");
}

function todayTaskTitle(item: CoachTask): string {
  if (
    item.routineId === "routine-email" &&
    item.title === "Go through email and export what matters"
  )
    return "Review email";
  return item.title;
}

function PriorityControl({
  title,
  rank,
  count,
  focused,
  onStep,
}: {
  title: string;
  rank: number;
  count: number;
  focused: boolean;
  onStep: (delta: -1 | 1) => void;
}) {
  const controls = useId();
  const [hovered, setHovered] = useState(false);
  const [opened, setOpened] = useState(false);
  const expanded = hovered || opened;
  const valueRef = useRef<HTMLButtonElement>(null);
  const closeControlsWithEscape = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setHovered(false);
    setOpened(false);
    valueRef.current?.focus();
  };
  return (
    <fieldset
      className="coach-day-rank"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpened(false);
      }}
    >
      <legend className="sr-only">Priority controls</legend>
      <button
        ref={valueRef}
        type="button"
        className="coach-rank-value"
        aria-label={`Priority for ${title}: ${rank}`}
        aria-controls={expanded ? controls : undefined}
        aria-expanded={expanded}
        onClick={() => setOpened(true)}
        onKeyDown={(event) => {
          closeControlsWithEscape(event);
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          if (event.key === "ArrowLeft" && rank < count) onStep(1);
          if (event.key === "ArrowRight" && rank > 1) onStep(-1);
        }}
      >
        {rank}
      </button>
      {expanded && (
        <span id={controls} className="coach-rank-controls">
          <button
            type="button"
            className="coach-rank-lower"
            onKeyDown={closeControlsWithEscape}
            disabled={rank >= count}
            title="Lower priority"
            aria-label={`Lower priority for ${title}`}
            onClick={() => onStep(1)}
          >
            <Icon name="arrow-down" />
          </button>
          <button
            type="button"
            className="coach-rank-raise"
            onKeyDown={closeControlsWithEscape}
            disabled={rank <= 1}
            title="Raise priority"
            aria-label={`Raise priority for ${title}`}
            onClick={() => onStep(-1)}
          >
            <Icon name="arrow-up" />
          </button>
        </span>
      )}
      {focused && <span className="coach-day-focus" role="img" aria-label="Current focus" />}
    </fieldset>
  );
}

export function CoachTodayRail({
  desktopId,
  store,
  connected,
  activeTaskId,
  activeEventId,
  onOpenTask,
  onOpenEvent,
}: CoachTodayProps) {
  const { tracker, today, update } = store;
  const [adding, setAdding] = useState(false);
  const [type, setType] = useState<CoachEntryType>("note");
  const [when, setWhen] = useState("");
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [problem, setProblem] = useState("");
  const [text, setText] = useState(() => inboxDrafts.get(desktopId) ?? "");
  const inboxDisclosure = useRef<HTMLDetailsElement>(null);
  const rail = useRef<HTMLElement>(null);
  const [allSectionsOpen, setAllSectionsOpen] = useState(false);
  const accordionSections = () =>
    rail.current?.querySelectorAll<HTMLDetailsElement>(".coach-earlier, .coach-earlier-date");
  const syncAccordion = () => {
    const sections = accordionSections();
    setAllSectionsOpen(Boolean(sections?.length && Array.from(sections).every((section) => section.open)));
  };
  const toggleAccordion = () => {
    const sections = accordionSections();
    if (!sections) return;
    const open = !Array.from(sections).every((section) => section.open);
    for (const section of sections) section.open = open;
    setAllSectionsOpen(open);
  };
  const input = useRef<HTMLTextAreaElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const captureId = useId();
  const dragged = useRef<string | null>(null);
  const [drop, setDrop] = useState<{ key: string; placement: "before" | "after" } | null>(null);
  const [listStatus, setListStatus] = useState("");
  useEffect(() => {
    if (adding) input.current?.focus();
  }, [adding]);
  if (!connected) return null;

  const entries = todayEntries(tracker, today);
  const inbox = inboxItems(tracker);
  const upcoming = tracker.tasks
    .filter((item) => !item.doneAt && item.date > today)
    .sort((left, right) => left.date.localeCompare(right.date));
  const ranks = todayRanks(tracker, today, entries);
  const rankByKey = new Map(ranks.map((key, index) => [key, index + 1]));
  const current: TodayEntry[] = [];
  const earlier = new Map<string, TodayEntry[]>();
  let priorCount = 0;
  for (const entry of entries) {
    const { date } = entry.item;
    if (date >= today) current.push(entry);
    else {
      const items = earlier.get(date);
      if (items) items.push(entry);
      else earlier.set(date, [entry]);
      priorCount += 1;
    }
  }
  const moveRow = (
    groupKeys: string[],
    source: string,
    target: string,
    placement: "before" | "after",
  ) => {
    update((value) => reorderSidebarRows(value, groupKeys, source, target, placement));
    setListStatus("Display order changed.");
  };
  const clearDrag = () => {
    dragged.current = null;
    setDrop(null);
  };
  const position = (event: DragEvent<HTMLLIElement>) => {
    const { top, height } = event.currentTarget.getBoundingClientRect();
    return event.clientY < top + height / 2 ? "before" : "after";
  };
  const dragTarget = (key: string, groupKeys: string[]) => ({
    "data-reorder-key": key,
    "data-drop": drop?.key === key ? drop.placement : undefined,
    onDragOver: (event: DragEvent<HTMLLIElement>) => {
      const source = dragged.current;
      if (!source || source === key || !groupKeys.includes(source)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const placement = position(event);
      setDrop((previous) =>
        previous?.key === key && previous.placement === placement ? previous : { key, placement },
      );
    },
    onDragLeave: (event: DragEvent<HTMLLIElement>) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      setDrop((previous) => (previous?.key === key ? null : previous));
    },
    onDrop: (event: DragEvent<HTMLLIElement>) => {
      const source = dragged.current;
      if (!source || !groupKeys.includes(source)) return;
      event.preventDefault();
      event.stopPropagation();
      moveRow(groupKeys, source, key, position(event));
      clearDrag();
    },
  });
  const dragHandle = (key: string, groupKeys: string[]) => ({
    draggable: groupKeys.length > 1,
    "aria-keyshortcuts": groupKeys.length > 1 ? "Alt+ArrowUp Alt+ArrowDown" : undefined,
    onDragStart: (event: DragEvent<HTMLButtonElement>) => {
      dragged.current = key;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-coach-sidebar-item", key);
    },
    onDragEnd: clearDrag,
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      const order = sidebarRowOrder(tracker, groupKeys);
      const up = event.key === "ArrowUp";
      const target = order[order.indexOf(key) + (up ? -1 : 1)];
      if (!target) return;
      event.preventDefault();
      moveRow(groupKeys, key, target, up ? "before" : "after");
    },
  });
  const orderedRows = <T,>(
    items: T[],
    keyOf: (item: T) => string,
    render: (item: T, groupKeys: string[]) => ReactNode,
  ) => {
    const byKey = new Map(items.map((item) => [keyOf(item), item]));
    const keys = [...byKey.keys()];
    return sidebarRowOrder(tracker, keys).map((key) => {
      const item = byKey.get(key);
      return item === undefined ? null : render(item, keys);
    });
  };
  const renderEntry = (entry: TodayEntry, groupKeys: string[]) => {
    const { item } = entry;
    const checklist = isChecklistEntry(entry);
    const rank = rankByKey.get(entry.key);
    const active = entry.kind === "task" ? activeTaskId === item.id : activeEventId === item.id;
    const focused =
      !item.doneAt &&
      (entry.kind === "task" ? tracker.focus.now === item.id : tracker.focus.eventId === item.id);
    const summary =
      entry.kind === "task"
        ? entry.item.entryType === "event"
          ? [entry.item.time || "All day", entry.item.endTime].filter(Boolean).join("–")
          : entry.item.date < today
            ? taskSummary(entry.item, today, false)
            : [
                entry.item.time,
                entry.item.doneAt ? entry.item.outcome || "Done" : entry.item.project,
              ]
                .filter(Boolean)
                .join(" · ")
        : `${entry.item.start ? [entry.item.start, entry.item.end].filter(Boolean).join("–") : "All day"} · Calendar`;
    const icon =
      entry.kind === "event" || entry.item.entryType === "event"
        ? "calendar"
        : entry.item.kind === "reminder"
          ? "timer"
          : entry.item.kind === "guided"
            ? "layers"
            : "list";
    return (
      <li
        className={`coach-day-row${checklist ? "" : " coach-day-unranked"}`}
        key={entry.key}
        {...dragTarget(entry.key, groupKeys)}
      >
        {checklist && (
          <label className="coach-day-check">
            <input
              type="checkbox"
              checked={Boolean(item.doneAt)}
              aria-label={`${item.doneAt ? "Reopen" : "Complete"} ${item.title}`}
              onChange={() =>
                update((value) => toggleTodayCompletion(value, entry, today, localClock().iso))
              }
            />
          </label>
        )}
        <button
          type="button"
          className="coach-day-item"
          {...dragHandle(entry.key, groupKeys)}
          title={item.title}
          aria-current={active ? true : undefined}
          onClick={() => (entry.kind === "task" ? onOpenTask(item.id) : onOpenEvent(item.id))}
        >
          <Icon name={icon} />
          <span>
            <strong>{entry.kind === "task" ? todayTaskTitle(entry.item) : item.title}</strong>
            {summary && <small>{summary}</small>}
          </span>
        </button>
        {rank !== undefined && (
          <PriorityControl
            title={item.title}
            rank={rank}
            count={ranks.length}
            focused={focused}
            onStep={(delta) => {
              update((value) => stepTodayRank(value, today, entry.key, delta));
              setListStatus(`Priority for ${item.title}: ${rank + delta}.`);
            }}
          />
        )}
      </li>
    );
  };
  const taskKey = (item: CoachTask) => `task:${item.id}`;
  const renderUnranked = (item: CoachTask, groupKeys: string[]) => (
    <li
      className="coach-day-row coach-day-unranked"
      key={item.id}
      {...dragTarget(taskKey(item), groupKeys)}
    >
      <button
        type="button"
        className="coach-day-item"
        {...dragHandle(taskKey(item), groupKeys)}
        title={item.title}
        aria-current={activeTaskId === item.id ? true : undefined}
        onClick={() => onOpenTask(item.id)}
      >
        <Icon
          name={
            item.entryType === "event" || item.date
              ? "calendar"
              : item.entryType === "note"
                ? "file"
                : "list"
          }
        />
        <span>
          <strong>{todayTaskTitle(item)}</strong>
          {item.date && <small>{taskSummary(item, today)}</small>}
        </span>
      </button>
    </li>
  );
  const closeCapture = () => {
    setAdding(false);
    add.current?.focus();
  };
  const create = () => {
    const item = inboxCapture(text, localClock().iso, type);
    if (!item || !store.ready) return;
    if ((when && !isDayKey(when)) || (type === "event" && !when)) {
      setProblem("Choose a valid date for the event.");
      return;
    }
    if (type === "event" && end && (!start || end < start)) {
      setProblem("Choose an end time after the start time.");
      return;
    }
    item.date = when;
    item.time = when && start ? start : undefined;
    item.endTime = type === "event" && end ? end : undefined;
    update((value) => ({ ...value, tasks: [...value.tasks, item] }));
    if (!when && inboxDisclosure.current) inboxDisclosure.current.open = true;
    else if (type !== "task") onOpenTask(item.id);
    inboxDrafts.delete(desktopId);
    setText("");
    closeCapture();
  };

  return (
    <aside ref={rail} className="coach-today-rail" aria-label="Today">
      <header className="coach-rail-head">
        <h2>
          <button
            type="button"
            className="coach-rail-toggle-all"
            disabled={!store.ready}
            aria-label={allSectionsOpen ? "Close all Today sections" : "Open all Today sections"}
            data-action-popover="none"
            onClick={toggleAccordion}
          >
            Today <small>{allSectionsOpen ? "Close all" : "Open all"}</small>
          </button>
        </h2>
        <button
          ref={add}
          type="button"
          className="coach-rail-add"
          disabled={!store.ready}
          aria-label="Add item"
          aria-controls={captureId}
          aria-expanded={adding}
          onClick={() => {
            if (adding) closeCapture();
            else {
              setType("note");
              setWhen("");
              setScheduleOpen(false);
              setStart("");
              setEnd("");
              setProblem("");
              setAdding(true);
            }
          }}
        >
          <Icon name="plus" />
        </button>
        <time dateTime={today}>{shortDayLabel(today)}</time>
      </header>
      {adding && (
        <form
          id={captureId}
          className="coach-rail-capture"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <fieldset className="coach-rail-types">
            <legend className="sr-only">Item type</legend>
            {(
              [
                ["note", "Note"],
                ["task", "To-do"],
                ["event", "Event"],
              ] as const
            ).map(([value, label]) => (
              <button
                type="button"
                aria-pressed={type === value}
                key={value}
                onClick={() => {
                  setType(value);
                  setProblem("");
                  if (value === "event" && !when) setWhen(today);
                }}
              >
                {label}
              </button>
            ))}
          </fieldset>
          <textarea
            ref={input}
            value={text}
            aria-label="New Inbox item"
            placeholder={
              type === "note"
                ? "Note or link"
                : type === "task"
                  ? "What needs doing?"
                  : "Event name"
            }
            title="Enter to add. Shift+Enter for a new line."
            rows={1}
            maxLength={20_000}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value) inboxDrafts.set(desktopId, value);
              else inboxDrafts.delete(desktopId);
              setText(value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.stopPropagation();
                closeCapture();
              } else if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                create();
              }
            }}
          />
          {type === "event" || scheduleOpen ? (
            <div className="coach-entry-schedule">
              <label>
                Date
                <input
                  type="date"
                  value={when}
                  onChange={(event) => setWhen(event.currentTarget.value)}
                />
              </label>
              <label>
                {type === "event" ? "Start" : "Time"}
                <input
                  type="time"
                  value={start}
                  onChange={(event) => setStart(event.currentTarget.value)}
                />
              </label>
              {type === "event" && (
                <label>
                  End
                  <input
                    type="time"
                    value={end}
                    onChange={(event) => setEnd(event.currentTarget.value)}
                  />
                </label>
              )}
              {type === "event" && !start && <small>All day</small>}
            </div>
          ) : (
            <button
              className="coach-rail-schedule"
              type="button"
              onClick={() => setScheduleOpen(true)}
            >
              Schedule
            </button>
          )}
          {problem && (
            <p className="coach-problem" role="alert">
              {problem}
            </p>
          )}
          <button type="submit" disabled={!text.trim()} title="Add item (Enter)">
            Add
          </button>
        </form>
      )}
      {!store.ready ? (
        <p className="coach-rail-quiet">{store.error || "Opening your tasks…"}</p>
      ) : (
        <>
          {ranks.length > 0 && <span className="coach-day-column-label">Priority</span>}
          <ul className="coach-day-list" aria-label="Today checklist">
            {orderedRows(current, (entry) => entry.key, renderEntry)}
          </ul>
          {priorCount > 0 && (
            <details className="coach-earlier" onToggle={syncAccordion}>
              <summary className="coach-day-disclosure">
                <Icon name="chevron-down" className="coach-day-chevron" />
                <Icon name="timer" className="coach-day-history" />
                <strong>
                  Earlier <small>{priorCount}</small>
                </strong>
              </summary>
              {[...earlier.keys()].reverse().map((date) => {
                const items = earlier.get(date) ?? [];
                return (
                  <details className="coach-earlier-date" key={date} onToggle={syncAccordion}>
                    <summary className="coach-day-disclosure">
                      <Icon name="chevron-down" className="coach-day-chevron" />
                      <strong>
                        <time dateTime={date}>
                          {shortDayLabel(date).replace(/^(\w{3})\w*/, "$1")}
                        </time>{" "}
                        <small>{items.length}</small>
                      </strong>
                    </summary>
                    <ul className="coach-day-list" aria-label={shortDayLabel(date)}>
                      {orderedRows(items, (entry) => entry.key, renderEntry)}
                    </ul>
                  </details>
                );
              })}
            </details>
          )}
          {upcoming.length > 0 && (
            <details className="coach-earlier" onToggle={syncAccordion}>
              <summary className="coach-day-disclosure">
                <Icon name="chevron-down" className="coach-day-chevron" />
                <Icon name="calendar" className="coach-day-history" />
                <strong>
                  Upcoming <small>{upcoming.length}</small>
                </strong>
              </summary>
              <ul className="coach-day-list" aria-label="Upcoming items">
                {orderedRows(upcoming, taskKey, renderUnranked)}
              </ul>
            </details>
          )}
          <details className="coach-earlier" ref={inboxDisclosure} onToggle={syncAccordion}>
            <summary className="coach-day-disclosure">
              <Icon name="chevron-down" className="coach-day-chevron" />
              <Icon name="inbox" className="coach-day-history" />
              <strong>
                Inbox <small>{inbox.length}</small>
              </strong>
            </summary>
            {inbox.length > 0 ? (
              <ul className="coach-day-list" aria-label="Inbox items">
                {orderedRows(inbox, taskKey, renderUnranked)}
              </ul>
            ) : (
              <p className="coach-rail-quiet">No unscheduled items</p>
            )}
          </details>
        </>
      )}
      <span className="sr-only" role="status">
        {listStatus}
      </span>
    </aside>
  );
}

export function CoachTodayStrip(props: CoachTodayProps & { edge?: "top" | "bottom" }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open && panel.current?.closest(".with-scrolling-today")) {
      panel.current.scrollIntoView({ block: "start" });
    }
  }, [open]);
  if (!props.connected) return null;
  const { store, edge = "top" } = props;
  return (
    <section className={`coach-today-strip edge-${edge}${open ? " open" : ""}`} aria-label="Today">
      <div className="coach-strip-line">
        <button
          type="button"
          className="coach-strip-toggle"
          aria-controls={panelId}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <b>Today</b> <time dateTime={store.today}>{shortDayLabel(store.today)}</time>
        </button>
      </div>
      <div ref={panel} id={panelId} className="coach-strip-panel" hidden={!open}>
        <CoachTodayRail {...props} />
      </div>
    </section>
  );
}

export function CoachTools({ tools }: { tools: TodayTool[] }) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  return (
    <div className="coach-tools">
      <button
        type="button"
        className="coach-tools-trigger"
        popoverTarget={id}
        onClick={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          if (!panel.current) return;
          panel.current.style.top = `${bounds.bottom + 6}px`;
          panel.current.style.right = `${Math.max(8, window.innerWidth - bounds.right)}px`;
        }}
      >
        <Icon name="grid" /> Tools
      </button>
      <div
        className="coach-tools-popover"
        ref={panel}
        id={id}
        popover="auto"
        role="dialog"
        aria-label="Tools"
      >
        <header>
          <strong>Tools</strong>
          <button
            type="button"
            aria-label="Close Tools"
            popoverTarget={id}
            popoverTargetAction="hide"
          >
            <Icon name="close" />
          </button>
        </header>
        <ul>
          {tools.map((tool) => (
            <li key={tool.label}>
              <button
                type="button"
                onClick={() => {
                  panel.current?.hidePopover();
                  tool.onOpen();
                }}
              >
                <Icon name={tool.icon} />
                <span>{tool.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
