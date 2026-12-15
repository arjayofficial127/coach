import type { NativeMarkdownDocument } from "../shared/contracts";
import { Icon } from "./icon";

interface NativeFolder {
  name: string;
  files: NativeMarkdownDocument[];
  folders: Map<string, NativeFolder>;
}

function folder(name: string): NativeFolder {
  return { name, files: [], folders: new Map() };
}

function folderTree(documents: readonly NativeMarkdownDocument[]): NativeFolder {
  const root = folder("Opened folder");
  if (!documents.length) return root;
  const directories = documents.map(({ path }) => path.split("/").slice(0, -1));
  const parent = directories[0] ?? [];
  const common = parent.findIndex((part, index) =>
    directories.some((path) => path[index] !== part),
  );
  const depth = common < 0 ? parent.length : common;
  root.name = parent[depth - 1] || "Opened folder";
  documents.forEach((document, index) => {
    let current = root;
    for (const part of directories[index]?.slice(depth) ?? []) {
      const next = current.folders.get(part) ?? folder(part);
      current.folders.set(part, next);
      current = next;
    }
    current.files.push(document);
  });
  return root;
}

export function WorkspaceNativeTree({
  documents,
  activeId,
  query,
  open,
}: {
  documents: readonly NativeMarkdownDocument[];
  activeId?: string;
  query: string;
  open: (document: NativeMarkdownDocument) => void;
}) {
  const root = folderTree(documents);
  const normalizedQuery = query.trim().toLowerCase();
  const row = (document: NativeMarkdownDocument) => (
    <li className="ws-tree-item" key={document.id}>
      <button
        type="button"
        className={`ws-tree-row${activeId === document.id ? " is-active" : ""}`}
        aria-current={activeId === document.id ? "page" : undefined}
        onClick={() => open(document)}
      >
        <Icon name="file" /> <span className="ws-tree-entry-title">{document.name}</span>
      </button>
    </li>
  );
  const branch = (value: NativeFolder) => (
    <details className="ws-native-folder" open>
      <summary>
        <Icon name="folder" /> {value.name}
      </summary>
      <ul className="ws-tree-list">
        {[...value.folders]
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([name, child]) => (
            <li className="ws-tree-item" key={name}>
              {branch(child)}
            </li>
          ))}
        {value.files.map(row)}
      </ul>
    </details>
  );
  if (!documents.length) return null;
  return normalizedQuery ? (
    <ul className="ws-tree-list">
      {documents.filter(({ path }) => path.toLowerCase().includes(normalizedQuery)).map(row)}
    </ul>
  ) : (
    branch(root)
  );
}
