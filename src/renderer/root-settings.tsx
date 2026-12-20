import { useState } from "react";
import type { CoachRootAction, CoachRootsState } from "../shared/contracts";
import { Icon } from "./icon";

export function RootSettings({
  state,
  openDesktopFolder,
}: {
  state: CoachRootsState;
  openDesktopFolder?: () => Promise<void>;
}) {
  const [pending, setPending] = useState<CoachRootAction | null>(null);
  const [error, setError] = useState("");

  const run = async (action: CoachRootAction, id?: string) => {
    setPending(action);
    setError("");
    try {
      if ((await window.lattice.roots.perform(action, id)) && action !== "reveal") return;
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Coach could not complete the root operation.",
      );
    }
    setPending(null);
  };

  return (
    <section
      className="settings-card local-workspace-settings-card root-settings"
      data-settings-local-workspace
    >
      <div className="settings-card-icon green">
        <Icon name="folder" />
      </div>
      <div className="settings-card-copy">
        <h2>Workspace roots</h2>
        <p>Each root keeps its own files, tasks, layout, and browser profiles.</p>
      </div>
      <div className="root-settings-actions">
        <button
          type="button"
          className="settings-action primary"
          disabled={pending !== null}
          onClick={() => void run("choose")}
        >
          Open or create folder
        </button>
        <button
          type="button"
          className="settings-action"
          disabled={pending !== null}
          onClick={() => void run("import")}
        >
          Import ZIP
        </button>
        {openDesktopFolder && (
          <button
            type="button"
            className="settings-action"
            disabled={pending !== null}
            onClick={() =>
              void openDesktopFolder().catch((cause: unknown) => {
                setError(
                  cause instanceof Error
                    ? cause.message
                    : "Coach could not show the desktop folder.",
                );
              })
            }
          >
            Open desktop folder
          </button>
        )}
        {state.activeId && (
          <button
            type="button"
            className="settings-action"
            disabled={pending !== null}
            onClick={() => void run("export")}
          >
            Export ZIP
          </button>
        )}
      </div>
      {state.roots.length > 0 && (
        <ul className="root-settings-list" aria-label="Saved roots">
          {state.roots.map((root) => (
            <li key={root.id} className="root-settings-row">
              <div>
                <strong>{root.name}</strong>
                {root.id === state.activeId && <span> · Current</span>}
                {!root.available && <span> · Folder unavailable</span>}
                <p>{root.location}</p>
              </div>
              {root.id === state.activeId ? (
                <button
                  type="button"
                  className="settings-action"
                  disabled={pending !== null}
                  onClick={() => void run("reveal", root.id)}
                >
                  Show folder
                </button>
              ) : (
                <button
                  type="button"
                  className="settings-action"
                  aria-label={`Switch to ${root.name}`}
                  disabled={pending !== null || !root.available}
                  onClick={() => void run("open", root.id)}
                >
                  Switch
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {pending === "import" && (
        <p className="root-settings-message" role="status">
          Importing the root…
        </p>
      )}
      {error && (
        <p className="root-settings-message" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
