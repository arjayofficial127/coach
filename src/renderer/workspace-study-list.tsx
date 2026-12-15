import { type ReactNode, useState } from "react";
import {
  type CoachCanvas,
  type CoachCanvasNode,
  canvasNodeTitle,
  newCanvasId,
} from "../shared/coach-canvas";
import {
  firstStudyView,
  type StudyListView,
  studyItemType,
  type studyLayout,
  studyOrder,
} from "./workspace-study-model";

export type StudyLayout = ReturnType<typeof studyLayout>;

export function WorkspaceStudyList({
  document,
  layout,
  onLayout,
  onLocate,
  renderItem,
  disabled,
}: {
  document: CoachCanvas;
  layout: StudyLayout;
  onLayout: (layout: StudyLayout) => void;
  onLocate: (id: string) => void;
  renderItem: (node: CoachCanvasNode) => ReactNode;
  disabled: boolean;
}) {
  const [editingName, setEditingName] = useState<string | null>(null);
  const [openItems, setOpenItems] = useState<Set<string>>(() => new Set());
  const [dragId, setDragId] = useState<string | null>(null);
  const view = layout.views.find((item) => item.id === layout.active) ?? firstStudyView;
  const ordered = studyOrder(document.nodes, view);
  const patch = (values: Partial<StudyListView>) =>
    onLayout({
      ...layout,
      views: layout.views.map((item) => (item.id === view.id ? { ...item, ...values } : item)),
    });
  const groups = new Map<string, CoachCanvasNode[]>();
  for (const node of ordered) {
    const key =
      view.group === "type"
        ? studyItemType(node)
        : view.group === "layer"
          ? (document.coach.layers.find((layer) => layer.id === node.coach?.layer)?.name ??
            "Unassigned")
          : "";
    const members = groups.get(key) ?? [];
    members.push(node);
    groups.set(key, members);
  }
  const move = (from: string, to: string) => {
    if (disabled || view.sort !== "manual" || from === to) return;
    const next = ordered.map((item) => item.id);
    const index = next.indexOf(from);
    const target = next.indexOf(to);
    if (index < 0 || target < 0) return;
    next.splice(index, 1);
    next.splice(target, 0, from);
    patch({ order: next });
  };
  return (
    <section className="cv-study-list" aria-label="Board items">
      <div className="cv-study-controls">
        <label>
          List view{" "}
          <select
            value={view.id}
            disabled={disabled}
            onChange={(event) => {
              setEditingName(null);
              onLayout({ ...layout, active: event.target.value });
            }}
          >
            {layout.views.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={disabled || layout.views.length >= 32}
          onClick={() => {
            const id = newCanvasId();
            onLayout({
              ...layout,
              active: id,
              views: [
                ...layout.views,
                { ...view, id, name: "New view", order: ordered.map((item) => item.id) },
              ],
            });
            setEditingName("New view");
          }}
        >
          New view
        </button>
        <button type="button" disabled={disabled} onClick={() => setEditingName(view.name)}>
          Rename view
        </button>
        {editingName !== null && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!editingName.trim()) return;
              patch({ name: editingName.trim() });
              setEditingName(null);
            }}
          >
            <input
              aria-label="View name"
              maxLength={80}
              value={editingName}
              onChange={(event) => setEditingName(event.target.value)}
              required
            />{" "}
            <button type="submit">Save name</button>
          </form>
        )}
        <label>
          Group by{" "}
          <select
            value={view.group}
            disabled={disabled}
            onChange={(event) => {
              const group = event.target.value;
              patch({ group: group === "type" || group === "layer" ? group : "none" });
            }}
          >
            <option value="none">None</option>
            <option value="type">Type</option>
            <option value="layer">Layer</option>
          </select>
        </label>
        <label>
          Order by{" "}
          <select
            value={view.sort}
            disabled={disabled}
            onChange={(event) => {
              const sort = event.target.value;
              patch({
                sort:
                  sort === "type" || sort === "title" || sort === "title-desc" ? sort : "manual",
              });
            }}
          >
            <option value="manual">Manual</option>
            <option value="title">Title A–Z</option>
            <option value="title-desc">Title Z–A</option>
            <option value="type">Type</option>
          </select>
        </label>
      </div>
      {!ordered.length && <p>Add a file, text, or link to start this board.</p>}
      {[...groups].map(([group, items]) => (
        <section key={group}>
          {group && <h3>{group}</h3>}
          <ul>
            {items.map((node, index) => (
              <li
                key={node.id}
                onDragOver={(event) => {
                  if (dragId && view.sort === "manual" && !disabled) event.preventDefault();
                }}
                onDrop={(event) => {
                  if (!dragId) return;
                  event.preventDefault();
                  move(dragId, node.id);
                  setDragId(null);
                }}
              >
                <details
                  onToggle={(event) => {
                    const open = event.currentTarget.open;
                    setOpenItems((current) => {
                      if (current.has(node.id) === open) return current;
                      const next = new Set(current);
                      if (open) next.add(node.id);
                      else next.delete(node.id);
                      return next;
                    });
                  }}
                >
                  <summary>
                    {canvasNodeTitle(node)} <small>{studyItemType(node)}</small>
                  </summary>
                  {openItems.has(node.id) && renderItem(node)}
                </details>
                <div className="cv-study-row-actions">
                  <button type="button" onClick={() => onLocate(node.id)}>
                    Show on board
                  </button>
                  {view.sort === "manual" && !disabled && (
                    <>
                      <button
                        type="button"
                        aria-label={`Reorder ${canvasNodeTitle(node)}`}
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.setData("text/plain", node.id);
                          setDragId(node.id);
                        }}
                        onDragEnd={() => setDragId(null)}
                      >
                        ↕
                      </button>
                      <button
                        type="button"
                        aria-label="Move item up"
                        disabled={index === 0}
                        onClick={() => move(node.id, items[index - 1]?.id ?? node.id)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label="Move item down"
                        disabled={index === items.length - 1}
                        onClick={() => move(node.id, items[index + 1]?.id ?? node.id)}
                      >
                        ↓
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
