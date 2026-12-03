export type PostDraft = {
  id: string;
  title: string;
  body: string;
  tagsText: string;
  location: string;
  type: string;
  commentPolicy: string;
  sharePolicy: string;
  file?: Blob;
  fileName?: string;
  kind?: "image" | "video";
  updatedAt: number;
};

const DB_NAME = "maestra-drafts";
const STORE = "posts";

function openDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function savePostDraft(draft: PostDraft) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(draft);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadPostDraft(id: string) {
  const db = await openDb();
  const draft = await new Promise<PostDraft | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(id);
    request.onsuccess = () => resolve(request.result as PostDraft | undefined);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return draft;
}

export async function deletePostDraft(id: string) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
