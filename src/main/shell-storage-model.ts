const SHELL_KEYS = new Set([
  "lattice.workspace.v1",
  "lattice.session.v1",
  "lattice.settings.v1",
  "lattice.settings.v2",
  "lattice.shell-zoom.v1",
  "lattice.navigation-mode.v1",
  "lattice.navigation-width.v1",
  "lattice.browser-history.v1",
  "lattice.top-tab-order.v1",
  "lattice.focus.v1",
  "lattice.shell-location.v1",
  "lattice.runnable-apps.v1",
  "coach.dashboard.v1",
  "coach.dashboard.site-icons.v1",
  "coach.files-tree-width.v1",
  "coach.open-file-tabs.v1",
  "coach.folder-order.v1",
]);

export const SHELL_MIGRATION_PAGE = "/__coach-storage-migration__.html";
export const SHELL_MIGRATION_MARKER = "coach.shell-origin-migration.v1";
export const LEGACY_SHELL_ORIGINS = ["http://127.0.0.1:5173", "http://localhost:5173"];

export function isShellStorageKey(key: string): boolean {
  const base = key.replace(/\.profile\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, "");
  return SHELL_KEYS.has(base);
}

export function shellStorageSnapshot(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  let bytes = 0;
  for (const [key, item] of Object.entries(value)) {
    if (!isShellStorageKey(key) || typeof item !== "string") continue;
    bytes += Buffer.byteLength(key) + Buffer.byteLength(item);
    if (bytes > 8 * 1024 * 1024)
      throw new Error("Saved Coach settings exceed the migration limit.");
    result[key] = item;
  }
  return result;
}

export function hasShellWorkspace(snapshot: Record<string, string>): boolean {
  return Object.keys(snapshot).some(
    (key) => key === "lattice.workspace.v1" || key.startsWith("lattice.workspace.v1.profile."),
  );
}

// An existing installed workspace always wins, including one intentionally using default names.
export function planShellMigration(source: unknown, destination: unknown): Record<string, string> {
  const previous = shellStorageSnapshot(source);
  const current = shellStorageSnapshot(destination);
  if (hasShellWorkspace(current) || !hasShellWorkspace(previous)) return {};
  return Object.fromEntries(Object.entries(previous).filter(([key]) => !(key in current)));
}
