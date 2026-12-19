import {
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
import { useCoachRowDrag } from "./use-coach-row-drag";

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

type TodayDisclosure = "earlier" | "upcoming" | "inbox" | "completed" | "strip";

function parseTodayDisclosure(value: string | null) {
  return value === "open" ? true : value === "closed" ? false : null;
}

function useTodayDisclosure(desktopId: string, disclosure: TodayDisclosure, defaultOpen: boolean) {
  const key = `coach.today-disclosure.v1:${encodeURIComponent(desktopId)}:${disclosure}`;
  const [stored, setStored] = useState<boolean | null>(() => {
    try {
      return parseTodayDisclosure(localStorage.getItem(key));
    } catch {
      return null;
    }
  });
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null)
        setStored(parseTodayDisclosure(event.newValue));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  const setOpen = (open: boolean) => {
    setStored(open);
    try {
      localStorage.setItem(key, open ? "open" : "closed");
    } catch {
      // Keep the current window usable when persistent storage is unavailable.
    }
  };
  return [stored ?? defaultOpen, setOpen] as const;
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
        #{rank}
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
  const [type, setType] = useState<CoachEntryType>("task");
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const when = chosenDate ?? (type === "note" ? "" : today);
  const destination = !when ? "Inbox" : type === "note" ? "Timeline" : when === today ? "Today" : "";
  const submitLabel = destination ? `Add to ${destination}` : "Add";
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [problem, setProblem] = useState("");
  const [text, setText] = useState(() => inboxDrafts.get(desktopId) ?? "");
  const [earlierOpen, setEarlierOpen] = useTodayDisclosure(desktopId, "earlier", true);
  const [upcomingOpen, setUpcomingOpen] = useTodayDisclosure(desktopId, "upcoming", true);
  const [inboxOpen, setInboxOpen] = useTodayDisclosure(desktopId, "inbox", true);
  const [completedOpen, setCompletedOpen] = useTodayDisclosure(desktopId, "completed", false);
  const input = useRef<HTMLTextAreaElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const captureId = useId();
  const [listStatus, setListStatus] = useState("");
  useEffect(() => {
    if (adding) input.current?.focus();
  }, [adding]);
  const moveRow = (
    groupKeys: string[],
    source: string,
    target: string,
    placement: "before" | "after",
  ) => {
    update((value) => reorderSidebarRows(value, groupKeys, source, target, placement));
    setListStatus("Display order changed.");
  };
  const dragRow = useCoachRowDrag(moveRow);
  if (!connected) return null;

  const entries = todayEntries(tracker, today);
  const inbox = inboxItems(tracker);
  const upcoming = tracker.tasks
    .filter((item) => !item.doneAt && item.date > today)
    .sort((left, right) => left.date.localeCompare(right.date));
  const ranks = todayRanks(tracker, today, entries);
  const rankByKey = new Map(ranks.map((key, index) => [key, index + 1]));
  const current = entries.filter(({ item }) => !item.doneAt && item.date >= today);
  const earlier = entries
    .filter(({ item }) => !item.doneAt && item.date < today)
    .sort((left, right) => right.item.date.localeCompare(left.item.date));
  const completed = entries.filter(({ item }) => item.doneAt);
  const allSectionsOpen =
    (!earlier.length || earlierOpen) &&
    (!upcoming.length || upcomingOpen) &&
    (!completed.length || completedOpen) &&
    inboxOpen;
  const toggleAccordion = () => {
    const open = !allSectionsOpen;
    setEarlierOpen(open);
    setUpcomingOpen(open);
    setInboxOpen(open);
    setCompletedOpen(open);
  };
  const rowInteraction = (key: string, groupKeys: string[], open: () => void) => ({
    role: "button",
    tabIndex: 0,
    "aria-keyshortcuts": groupKeys.length > 1 ? "Alt+ArrowUp Alt+ArrowDown" : undefined,
    onClick: open,
    onKeyUp: (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === " " && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        open();
      }
    },
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === " " || event.key === "Enter") {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        if (event.key === "Enter" && !event.repeat) open();
        return;
      }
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
    return (
      <li
        className={`coach-day-row${checklist ? "" : " coach-day-unranked"}`}
        key={entry.key}
        {...dragRow(entry.key, groupKeys)}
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
        <div
          className="coach-day-item"
          {...rowInteraction(entry.key, groupKeys, () =>
            entry.kind === "task" ? onOpenTask(item.id) : onOpenEvent(item.id),
          )}
          title={item.title}
          aria-current={active ? true : undefined}
        >
          <span>
            <strong>{entry.kind === "task" ? todayTaskTitle(entry.item) : item.title}</strong>
            {summary && <small>{summary}</small>}
          </span>
        </div>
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
      {...dragRow(taskKey(item), groupKeys)}
    >
      <div
        className="coach-day-item"
        {...rowInteraction(taskKey(item), groupKeys, () => onOpenTask(item.id))}
        title={item.title}
        aria-current={activeTaskId === item.id ? true : undefined}
      >
        <span>
          <strong>{todayTaskTitle(item)}</strong>
          {item.date && <small>{taskSummary(item, today)}</small>}
        </span>
      </div>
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
    if (!when) setInboxOpen(true);
    else if (type !== "task") onOpenTask(item.id);
    inboxDrafts.delete(desktopId);
    setText("");
    closeCapture();
  };

  return (
    <aside className="coach-today-rail" aria-label="Today">
      <header className="coach-rail-head">
        <h2>
          <button
            type="button"
            className="coach-rail-toggle-all"
            disabled={!store.ready}
            aria-label={allSectionsOpen ? "Hide all Today groups" : "Show all Today groups"}
            data-action-popover="none"
            onClick={toggleAccordion}
          >
            Today
            <Icon name="chevron-down" className={allSectionsOpen ? "coach-hide-groups" : undefined} />
          </button>
        </h2>
        <button
          ref={add}
          type="button"
          className="coach-rail-add"
          disabled={!store.ready}
          aria-label="Add to Today"
          aria-controls={captureId}
          aria-expanded={adding}
          onClick={() => {
            if (adding) closeCapture();
            else {
              setType("task");
              setChosenDate(null);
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
          <textarea
            ref={input}
            value={text}
            aria-label={type === "task" ? "New to-do" : type === "event" ? "New event" : "New note"}
            placeholder={
              type === "note"
                ? "Note or link"
                : type === "task"
                  ? "What needs doing?"
                  : "Event name"
            }
            title="Enter to add. Shift+Enter for a new line."
            data-action-popover="none"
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
          {(type === "event" || scheduleOpen) && (
            <div className="coach-entry-schedule">
              <label>
                Date
                <input
                  type="date"
                  value={when}
                  onChange={(event) => setChosenDate(event.currentTarget.value)}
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
              {type !== "event" && when && (
                <button
                  type="button"
                  className="coach-rail-schedule"
                  onClick={() => {
                    setChosenDate("");
                    setStart("");
                    setProblem("");
                    setScheduleOpen(false);
                  }}
                >
                  No date
                </button>
              )}
            </div>
          )}
          {problem && (
            <p className="coach-problem" role="alert">
              {problem}
            </p>
          )}
          <div className="coach-rail-capture-actions">
            <select
              className="coach-rail-type"
              value={type}
              aria-label="Item type"
              onChange={(event) => {
                const value = event.currentTarget.value as CoachEntryType;
                setType(value);
                setProblem("");
                if (value === "event" && !when) setChosenDate(null);
              }}
            >
              <option value="note">Note</option>
              <option value="task">To-do</option>
              <option value="event">Event</option>
            </select>
            {type !== "event" && (
              <button
                className="coach-rail-date"
                type="button"
                aria-label="Change date"
                aria-expanded={scheduleOpen}
                title={when ? shortDayLabel(when) : "No date"}
                onClick={() => setScheduleOpen((open) => !open)}
              >
                <Icon name="calendar" />
              </button>
            )}
            <button type="submit" disabled={!text.trim()} title={`${submitLabel} (Enter)`}>
              {submitLabel}
            </button>
          </div>
        </form>
      )}
      {!store.ready ? (
        <p className="coach-rail-quiet">{store.error || "Opening your tasks…"}</p>
      ) : (
        <>
          <ul className="coach-day-list" aria-label="Today checklist">
            {orderedRows(current, (entry) => entry.key, renderEntry)}
          </ul>
          {earlier.length > 0 && (
            <details
              className="coach-earlier"
              open={earlierOpen}
              onToggle={(event) => {
                if (event.currentTarget.open !== earlierOpen) setEarlierOpen(event.currentTarget.open);
              }}
            >
              <summary className="coach-day-disclosure">
                Earlier <Icon name="chevron-down" className="coach-day-chevron" />
              </summary>
              <ul className="coach-day-list" aria-label="Earlier items">
                {orderedRows(earlier, (entry) => entry.key, renderEntry)}
              </ul>
            </details>
          )}
          {upcoming.length > 0 && (
            <details
              className="coach-earlier"
              open={upcomingOpen}
              onToggle={(event) => {
                if (event.currentTarget.open !== upcomingOpen) setUpcomingOpen(event.currentTarget.open);
              }}
            >
              <summary className="coach-day-disclosure">
                Upcoming <Icon name="chevron-down" className="coach-day-chevron" />
              </summary>
              <ul className="coach-day-list" aria-label="Upcoming items">
                {orderedRows(upcoming, taskKey, renderUnranked)}
              </ul>
            </details>
          )}
          <details
            className="coach-earlier"
            open={inboxOpen}
            onToggle={(event) => {
              if (event.currentTarget.open !== inboxOpen) setInboxOpen(event.currentTarget.open);
            }}
          >
            <summary className="coach-day-disclosure">
              Inbox <Icon name="chevron-down" className="coach-day-chevron" />
            </summary>
            {inbox.length > 0 ? (
              <ul className="coach-day-list" aria-label="Inbox items">
                {orderedRows(inbox, taskKey, renderUnranked)}
              </ul>
            ) : (
              <p className="coach-rail-quiet">No unscheduled items</p>
            )}
          </details>
          {completed.length > 0 && (
            <details
              className="coach-earlier"
              open={completedOpen}
              onToggle={(event) => {
                if (event.currentTarget.open !== completedOpen)
                  setCompletedOpen(event.currentTarget.open);
              }}
            >
              <summary className="coach-day-disclosure">
                Completed <Icon name="chevron-down" className="coach-day-chevron" />
              </summary>
              <ul className="coach-day-list" aria-label="Completed items">
                {orderedRows(completed, (entry) => entry.key, renderEntry)}
              </ul>
            </details>
          )}
        </>
      )}
      <span className="sr-only" role="status">
        {listStatus}
      </span>
    </aside>
  );
}

export function CoachTodayStrip(
  props: CoachTodayProps & { edge?: "top" | "bottom"; initiallyOpen?: boolean },
) {
  const [open, setOpen] = useTodayDisclosure(props.desktopId, "strip", props.initiallyOpen ?? false);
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
          onClick={() => setOpen(!open)}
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
