import { useRef, useState } from "react";
import { MAX_COACH_NOTE_LENGTH } from "../shared/coach-task-history";
import { changeTodayRank, scheduleInboxItem, todayRanks } from "../shared/coach-today-list";
import {
  type CoachEntryType,
  type CoachTask,
  type CoachTracker,
  entryTypeOf,
  moveTaskToDay,
  parseStepLines,
  parseTagText,
  stepLines,
  type TaskKind,
  updateTaskFields,
} from "../shared/coach-tracker";
import { firstHttpsLink } from "./coach-views-model";
import { isDayKey } from "./today-model";

function itemFields(item: CoachTask, tracker: CoachTracker, today: string) {
  const rank = todayRanks(tracker, today).indexOf(`task:${item.id}`) + 1;
  return {
    title: item.title,
    notes: item.notes,
    entryType: entryTypeOf(item),
    date: item.date,
    time: item.time ?? "",
    endTime: item.endTime ?? "",
    checkable: item.checkable ? "yes" : "",
    kind: item.kind,
    priority: rank ? String(rank) : "",
    assignee: item.assignee ?? "",
    place: item.place ?? "",
    project: item.project ?? "",
    tags: item.tags.map((tag) => `#${tag}`).join(" "),
    link: item.link ?? "",
    journalDay: item.journalDay ?? "",
    steps: stepLines(item.steps),
    outcome: item.outcome ?? "",
  };
}

export type ItemField = keyof ReturnType<typeof itemFields>;
export type ItemValues = Record<ItemField, string>;
type ItemDraft = Partial<Record<ItemField, { base: string; value: string }>>;
const keys = (draft: ItemDraft) => Object.keys(draft) as ItemField[];

function readDraft(key: string, fields: ItemValues): ItemDraft {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!stored || typeof stored !== "object") return {};
    const entries = (Object.keys(fields) as ItemField[]).flatMap((field) => {
      const edit = stored[field];
      return typeof edit?.base === "string" &&
        typeof edit.value === "string" &&
        edit.value !== fields[field]
        ? [[field, edit]]
        : [];
    });
    return Object.fromEntries(entries);
  } catch {
    return {};
  }
}

function writeDraft(key: string, draft: ItemDraft) {
  try {
    if (keys(draft).length) localStorage.setItem(key, JSON.stringify(draft));
    else localStorage.removeItem(key);
  } catch {
    // The open editor still keeps its changes when browser storage is unavailable.
  }
}

function overlay(fields: ItemValues, draft: ItemDraft): ItemValues {
  return Object.fromEntries(
    (Object.keys(fields) as ItemField[]).map((field) => [
      field,
      draft[field]?.value ?? fields[field],
    ]),
  ) as ItemValues;
}

export function applyItemDraft(
  tracker: CoachTracker,
  item: CoachTask,
  today: string,
  draft: ItemDraft,
): { tracker: CoachTracker; problem?: string } {
  const fields = itemFields(item, tracker, today);
  const values = overlay(fields, draft);
  const type = values.entryType as CoachEntryType;
  const actionable = type === "task" || (type === "event" && values.checkable === "yes");
  const rankable = actionable && Boolean(values.date && values.date <= today) && !item.doneAt;
  const edited = keys(draft).filter((field) => field !== "priority" || rankable);
  if (
    edited.some(
      (field) => fields[field] !== draft[field]?.base && fields[field] !== draft[field]?.value,
    )
  )
    return {
      tracker,
      problem:
        "A field changed since you started editing. Copy your changes, then discard the draft to see the latest values.",
    };
  const title = values.title.trim();
  if (!title) return { tracker, problem: "Enter a title." };
  if (values.notes.length > MAX_COACH_NOTE_LENGTH)
    return { tracker, problem: "Notes can contain up to 100,000 characters." };
  if ((type === "event" || values.date) && !isDayKey(values.date))
    return { tracker, problem: "Choose a valid date." };
  if (values.journalDay && !isDayKey(values.journalDay))
    return { tracker, problem: "Choose a valid journal date." };
  if (type === "event" && values.endTime && (!values.time || values.endTime < values.time))
    return { tracker, problem: "Choose an end time after the start time." };

  let link = item.link;
  if (draft.link) {
    link = undefined;
    if (values.link.trim()) {
      try {
        const input = values.link.trim();
        const url = new URL(input.includes("://") ? input : `https://${input}`);
        if (url.protocol !== "https:" || url.username || url.password) throw new Error();
        link = url.href;
      } catch {
        return { tracker, problem: "Enter an HTTPS link." };
      }
    }
  } else if ((draft.notes || draft.title) && (entryTypeOf(item) !== "task" || !item.date)) {
    const previous = firstHttpsLink(item.notes) ?? firstHttpsLink(item.title);
    if (!link || link === previous) link = firstHttpsLink(values.notes) ?? firstHttpsLink(title);
  }

  const scheduleChanged = values.date !== item.date;
  let next =
    scheduleChanged && values.date
      ? !item.date
        ? scheduleInboxItem(tracker, item.id, values.date, today)
        : moveTaskToDay(tracker, item.id, values.date)
      : tracker;
  const changes: Parameters<typeof updateTaskFields>[2] = {};
  if (draft.title) changes.title = title;
  if (draft.notes) changes.notes = values.notes;
  if (draft.entryType) changes.entryType = type;
  if (scheduleChanged) changes.date = values.date;
  if (draft.time || (scheduleChanged && !values.date))
    changes.time = values.date ? values.time || undefined : undefined;
  if (draft.endTime && type === "event") changes.endTime = values.endTime || undefined;
  if (draft.checkable || draft.entryType)
    changes.checkable = type === "event" && values.checkable === "yes" ? true : undefined;
  if (draft.kind && type === "task") changes.kind = values.kind as TaskKind;
  for (const field of ["assignee", "place", "project"] as const)
    if (draft[field]) changes[field] = values[field].trim() || undefined;
  if (draft.tags) changes.tags = parseTagText(values.tags);
  if (link !== item.link) changes.link = link;
  if (draft.journalDay) changes.journalDay = values.journalDay || undefined;
  else if (!item.journalDay && type === "note" && scheduleChanged)
    changes.journalDay = values.date || undefined;
  if (draft.steps && actionable) changes.steps = parseStepLines(values.steps, item.steps);
  if (draft.outcome && actionable) changes.outcome = values.outcome.trim() || undefined;

  if (Object.keys(changes).length) next = updateTaskFields(next, item.id, changes);
  if (draft.priority && rankable) {
    const count = todayRanks(next, today).length;
    const rank = Math.min(Number(values.priority), count);
    next = changeTodayRank(next, today, `task:${item.id}`, rank);
  }
  return { tracker: next };
}

export function useItemDraft(
  item: CoachTask | null,
  tracker: CoachTracker,
  today: string,
  scope: string,
) {
  const storageKey = `coach-item-draft:${JSON.stringify([scope, item?.id, item?.createdAt])}`;
  const fields = item ? itemFields(item, tracker, today) : undefined;
  const [draft, setDraft] = useState<ItemDraft>(() =>
    fields ? readDraft(storageKey, fields) : {},
  );
  const draftRef = useRef(draft);
  const [problem, setProblem] = useState("");
  const [revision, setRevision] = useState(0);
  function change(field: ItemField, value: string) {
    if (!fields) return;
    setProblem("");
    const current = draftRef.current;
    const updated = { ...current };
    if (value === fields[field]) delete updated[field];
    else updated[field] = { base: current[field]?.base ?? fields[field], value };
    draftRef.current = updated;
    writeDraft(storageKey, updated);
    setDraft(updated);
  }
  return {
    draft,
    change,
    values: fields ? overlay(fields, draft) : undefined,
    dirty: keys(draft).length > 0,
    problem,
    setProblem,
    revision,
    clear: () => {
      draftRef.current = {};
      writeDraft(storageKey, {});
      setDraft({});
      setProblem("");
      setRevision((value) => value + 1);
    },
  };
}
