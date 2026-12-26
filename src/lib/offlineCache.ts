import type { ComicFormat } from "@/lib/drive";

const DB_NAME = "hqread_offline_db";
const DB_VERSION = 1;
const STORE_NAME = "comics";

export interface OfflineComicMeta {
  id: string;
  title: string;
  format: ComicFormat;
  size: number;
  savedAt: number;
  hasThumbnail?: boolean;
  folderId?: string;
}

export interface OfflineComicRecord extends OfflineComicMeta {
  blob: Blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      reject(new Error("IndexedDB não suportado neste navegador."));
      return;
    }

    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Erro ao abrir cache offline."));
  });
}

export async function saveOfflineComic(
  record: OfflineComicRecord
): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Erro ao salvar HQ offline."));
  });
}

export async function getOfflineComic(
  id: string
): Promise<OfflineComicRecord | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () =>
        resolve((req.result as OfflineComicRecord | undefined) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function listOfflineComics(): Promise<OfflineComicMeta[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const records = (req.result as OfflineComicRecord[]) || [];
        const metas: OfflineComicMeta[] = records
          .map(({ id, title, format, size, savedAt, hasThumbnail, folderId }) => ({
            id,
            title,
            format,
            size,
            savedAt,
            hasThumbnail,
            folderId,
          }))
          .sort((a, b) => b.savedAt - a.savedAt);
        resolve(metas);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteOfflineComic(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
