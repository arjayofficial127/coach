const DATABASE_NAME = "coach.workspace-drafts";
const DRAFT_STORE = "drafts";

let database: Promise<IDBDatabase> | undefined;

function openDrafts(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(DRAFT_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    database = undefined;
    throw error;
  });
  return database;
}

export async function readDraftSnapshot(scope: string): Promise<unknown> {
  const connection = await openDrafts();
  return new Promise((resolve, reject) => {
    const request = connection.transaction(DRAFT_STORE).objectStore(DRAFT_STORE).get(scope);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function writeDraftSnapshot(scope: string, value: unknown): Promise<void> {
  const connection = await openDrafts();
  await new Promise<void>((resolve, reject) => {
    const transaction = connection.transaction(DRAFT_STORE, "readwrite", { durability: "strict" });
    const store = transaction.objectStore(DRAFT_STORE);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
    if (value === undefined) store.delete(scope);
    else store.put(value, scope);
  });
}
