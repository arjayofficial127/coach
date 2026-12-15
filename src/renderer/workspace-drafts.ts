import type { NativeMarkdownDocument, WorkspaceFileDocument } from "../shared/contracts";
import {
  isNativeTabPath,
  nativeWorkspaceDocument,
  type WorkspaceTab,
} from "./local-workspace-model";

import { readDraftSnapshot, writeDraftSnapshot } from "./draft-storage";

interface WorkspaceDraft {
  document: WorkspaceFileDocument;
  content: string;
  native?: NativeMarkdownDocument;
  nativeUntitled?: true;
}

const LEGACY_DRAFT_KEY = "coach.markdown-drafts.v1";
const LEGACY_IMPORT_KEY = "coach.markdown-drafts.imported";

function isNativeDocument(value: unknown): value is NativeMarkdownDocument {
  return Boolean(
    value &&
      typeof value === "object" &&
      "id" in value &&
      typeof value.id === "string" &&
      "name" in value &&
      typeof value.name === "string" &&
      "path" in value &&
      typeof value.path === "string" &&
      "content" in value &&
      typeof value.content === "string" &&
      "revision" in value &&
      typeof value.revision === "string",
  );
}

export async function importLegacyWorkspaceDrafts(desktopId: string): Promise<WorkspaceDraft[]> {
  if (await readDraftSnapshot(LEGACY_IMPORT_KEY)) return [];
  const stored = await readDraftSnapshot(`${LEGACY_DRAFT_KEY}:default`);
  let records = stored;
  if (records === undefined) {
    try {
      const legacy = localStorage.getItem(LEGACY_DRAFT_KEY);
      records = legacy ? JSON.parse(legacy) : undefined;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(records)) return [];
  return records.flatMap((value: unknown): WorkspaceDraft[] => {
    if (
      !value ||
      typeof value !== "object" ||
      !("key" in value) ||
      typeof value.key !== "string" ||
      !("draft" in value) ||
      typeof value.draft !== "string"
    )
      return [];
    const native =
      "document" in value && isNativeDocument(value.document) ? value.document : undefined;
    const document = nativeWorkspaceDocument(native, desktopId, `@native:legacy-${value.key}`);
    return value.draft === document.content
      ? []
      : [
          {
            document,
            content: value.draft,
            ...(native ? { native } : { nativeUntitled: true }),
          },
        ];
  });
}

export function markLegacyWorkspaceDraftsImported(): Promise<void> {
  return writeDraftSnapshot(LEGACY_IMPORT_KEY, true);
}

export async function readWorkspaceDrafts(scope: string): Promise<WorkspaceDraft[]> {
  const drafts = await readDraftSnapshot(scope);
  return Array.isArray(drafts) ? drafts.filter(isWorkspaceDraft) : [];
}

function isWorkspaceDraft(value: unknown): value is WorkspaceDraft {
  if (!value || typeof value !== "object" || !("document" in value) || !("content" in value))
    return false;
  const { content, document } = value;
  return (
    typeof content === "string" &&
    Boolean(
      document &&
        typeof document === "object" &&
        "relativePath" in document &&
        typeof document.relativePath === "string" &&
        document.relativePath.length &&
        "desktopId" in document &&
        typeof document.desktopId === "string" &&
        "name" in document &&
        typeof document.name === "string" &&
        "content" in document &&
        typeof document.content === "string" &&
        content !== document.content &&
        "fileType" in document &&
        (document.fileType === "markdown" ||
          document.fileType === "text" ||
          document.fileType === "canvas" ||
          document.fileType === "study" ||
          document.fileType === "coach") &&
        "updatedAt" in document &&
        typeof document.updatedAt === "string" &&
        (!isNativeTabPath(document.relativePath) ||
          ("native" in value && isNativeDocument(value.native)) ||
          ("nativeUntitled" in value && value.nativeUntitled === true)),
    )
  );
}

export async function persistWorkspaceDrafts(scope: string, tabs: readonly WorkspaceTab[]) {
  const drafts: WorkspaceDraft[] = tabs
    .filter((tab) => tab.draft !== tab.document.content)
    .map(({ document, draft, native, nativeUntitled }) => ({
      document,
      content: draft,
      native,
      nativeUntitled,
    }));
  await writeDraftSnapshot(scope, drafts.length ? drafts : undefined);
}

export function restoreWorkspaceTab(
  document: WorkspaceFileDocument | null,
  draft: WorkspaceDraft | undefined,
  native?: NativeMarkdownDocument,
): WorkspaceTab | null {
  if (document && (!draft || draft.content === document.content)) {
    return { document, draft: document.content, history: [], ...(native ? { native } : {}) };
  }
  if (!draft) return null;
  const unchanged =
    draft.nativeUntitled ||
    (native && draft.native
      ? native.revision === draft.native.revision
      : document &&
        document.updatedAt === draft.document.updatedAt &&
        document.content === draft.document.content);
  return {
    document: draft.document,
    draft: draft.content,
    history: [],
    ...(draft.native ? { native: draft.native } : {}),
    ...(draft.nativeUntitled ? { nativeUntitled: true } : {}),
    draftState: unchanged ? "recovered" : "conflict",
  };
}
