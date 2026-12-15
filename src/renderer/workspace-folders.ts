/** Create each missing folder along a desktop-relative path. Existing folders are left alone. */
export async function ensureWorkspaceFolder(desktopId: string, relativePath: string) {
  const api = window.lattice.localWorkspace;
  const segments = relativePath.split("/").filter(Boolean);
  let parent = "";
  for (const segment of segments) {
    const listing = await api.listDirectory({ desktopId, relativePath: parent });
    const existing = listing.entries.find((entry) => entry.name === segment);
    if (!existing) {
      try {
        await api.createEntry({ desktopId, parentPath: parent, name: segment, kind: "folder" });
      } catch (error) {
        // Another window may have created it in the meantime; anything else is real.
        const again = await api.listDirectory({ desktopId, relativePath: parent });
        if (!again.entries.some((entry) => entry.name === segment)) throw error;
      }
    } else if (existing.kind !== "folder") {
      throw new Error(`${segment} exists here as a file, so Coach cannot use it as a folder.`);
    }
    parent = parent ? `${parent}/${segment}` : segment;
  }
}

/** The desktop's area folders (their names can differ from the defaults). */
export async function desktopAreaFolders(desktopId: string) {
  const listing = await window.lattice.localWorkspace.listDirectory({
    desktopId,
    relativePath: "",
  });
  return {
    Planner: listing.areaFolders?.Planner ?? "Planner",
    Notes: listing.areaFolders?.Notes ?? "Notes",
    Files: listing.areaFolders?.Files ?? "Files",
    Inbox: listing.areaFolders?.Inbox ?? "Inbox",
  };
}
