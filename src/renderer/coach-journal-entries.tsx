import { useState } from "react";
import {
  type CoachTask,
  createInboxItem,
  finishTask,
  isActionable,
  localDayOf,
  localTimeOf,
  parseTagText,
  recordTaskOpened,
  reopenTask,
  setJournalToDo,
  shortDayLabel,
  updateTaskFields,
} from "../shared/coach-tracker";
import { type CoachStore, localClock } from "./coach-tracker-store";
import { firstHttpsLink } from "./coach-views-model";
import { Icon } from "./icon";
import { isDayKey } from "./today-model";
import { WorkspaceMarkdownEditor } from "./workspace-markdown-editor";

export function JournalEntries({ day, store }: { day: string; store: CoachStore }) {
  const [newTitle, setNewTitle] = useState("");
  const [adding, setAdding] = useState(false);
  const entries = store.tracker.tasks.filter(
    (item) =>
      item.entryType !== "event" && !item.routineId && (item.journalDay ?? item.date) === day,
  );

  return (
    <section className="coach-journal-entries" aria-label="Journal entries">
      {entries.map((item) => (
        <JournalEntryCard key={item.id} item={item} day={day} store={store} />
      ))}
      {adding ? (
        <form
          className="coach-entry-add"
          onSubmit={(event) => {
            event.preventDefault();
            const title = newTitle.trim();
            if (!title) return;
            const now = localClock().iso;
            const item = {
              ...createInboxItem(title, "", now),
              entryType: "note" as const,
              journalDay: day,
              openedAt: now,
            };
            store.update((value) => ({ ...value, tasks: [...value.tasks, item] }));
            setNewTitle("");
            setAdding(false);
          }}
        >
          <input
            // biome-ignore lint/a11y/noAutofocus: this field opens after the user clicks New entry.
            autoFocus
            aria-label="Entry title"
            placeholder="Entry title"
            value={newTitle}
            maxLength={300}
            onChange={(event) => setNewTitle(event.currentTarget.value)}
          />
          <button type="submit" disabled={!newTitle.trim()}>
            Add
          </button>
          <button type="button" onClick={() => setAdding(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <button type="button" className="coach-entry-add-button" onClick={() => setAdding(true)}>
          <Icon name="plus" /> New entry
        </button>
      )}
    </section>
  );
}

function stamp(value: string): string {
  if (!Number.isFinite(Date.parse(value))) return "";
  return `${shortDayLabel(localDayOf(value))}, ${localTimeOf(value)}`;
}

function JournalEntryCard({
  item,
  day,
  store,
}: {
  item: CoachTask;
  day: string;
  store: CoachStore;
}) {
  const { today, update } = store;
  const toDo = isActionable(item);
  const change = (fields: Parameters<typeof updateTaskFields>[2]) =>
    update((value) => updateTaskFields(value, item.id, { journalDay: day, ...fields }));
  const markOpened = () => {
    if (!item.openedAt) update((value) => recordTaskOpened(value, item.id, localClock().iso));
  };
  const setCompleted = () =>
    update((value) => {
      const next = item.doneAt
        ? reopenTask(value, item.id)
        : finishTask(value, item.id, { at: localClock().iso }, today);
      return { ...next, resume: value.resume };
    });
  const opened = item.openedAt ? stamp(item.openedAt) : "";
  const completed = item.doneAt ? stamp(item.doneAt) : "";

  return (
    <article className="coach-journal-entry">
      <div className="coach-journal-entry-title">
        {toDo && (
          <input
            type="checkbox"
            checked={Boolean(item.doneAt)}
            aria-label={`${item.doneAt ? "Reopen" : "Complete"} ${item.title}`}
            onFocus={markOpened}
            onChange={setCompleted}
          />
        )}
        <input
          className="coach-journal-title-input"
          aria-label="Journal entry title"
          key={item.title}
          defaultValue={item.title}
          maxLength={300}
          onFocus={markOpened}
          onBlur={(event) => {
            const title = event.currentTarget.value.trim() || item.title;
            event.currentTarget.value = title;
            if (title !== item.title) change({ title });
          }}
        />
      </div>
      <div className="coach-journal-entry-body">
        {!item.notes && <p className="coach-quiet">Write a note…</p>}
        <WorkspaceMarkdownEditor
          content={item.notes}
          onChange={(notes) => {
            change({ notes, link: firstHttpsLink(notes) ?? firstHttpsLink(item.title) });
            markOpened();
          }}
        />
      </div>
      {toDo && completed && <p className="coach-journal-complete">✓ Completed · {completed}</p>}
      <details
        className="coach-journal-properties"
        onToggle={(event) => {
          if (event.currentTarget.open) markOpened();
        }}
      >
        <summary>Details</summary>
        <div className="coach-journal-property-grid">
          <div className="coach-journal-toggle-row">
            <span>To do</span>
            <button
              type="button"
              className="coach-journal-switch"
              role="switch"
              aria-label={`To do for ${item.title}`}
              aria-checked={toDo}
              onClick={() => update((value) => setJournalToDo(value, item.id, day, !toDo))}
            >
              <span />
            </button>
          </div>
          <label>
            Tags
            <input
              defaultValue={item.tags.map((tag) => `#${tag}`).join(" ")}
              placeholder="Add tags"
              maxLength={500}
              onBlur={(event) => {
                const tags = parseTagText(event.currentTarget.value);
                if (tags.join() !== item.tags.join()) change({ tags });
              }}
            />
          </label>
          <label>
            Set for
            <input
              type="date"
              value={item.date}
              onChange={(event) => {
                const date = event.currentTarget.value;
                if (!date || isDayKey(date)) change({ date, time: date ? item.time : undefined });
              }}
            />
          </label>
          {item.date && (
            <label>
              Time
              <input
                type="time"
                value={item.time ?? ""}
                onChange={(event) => {
                  change({ time: event.currentTarget.value || undefined });
                }}
              />
            </label>
          )}
          <label>
            Assignee
            <input
              defaultValue={item.assignee ?? ""}
              placeholder="Add a name"
              maxLength={120}
              onBlur={(event) => {
                const assignee = event.currentTarget.value.trim();
                if (assignee !== (item.assignee ?? "")) change({ assignee: assignee || undefined });
              }}
            />
          </label>
          <label>
            Place
            <input
              defaultValue={item.place ?? ""}
              placeholder="Add a place"
              maxLength={200}
              onBlur={(event) => {
                const place = event.currentTarget.value.trim();
                if (place !== (item.place ?? "")) change({ place: place || undefined });
              }}
            />
          </label>
          {opened && (
            <div className="coach-journal-stamp">
              <span>Opened</span>
              <strong>{opened}</strong>
            </div>
          )}
          {toDo && !completed && (
            <div className="coach-journal-stamp">
              <span>Status</span>
              <strong>To do</strong>
            </div>
          )}
        </div>
      </details>
    </article>
  );
}
