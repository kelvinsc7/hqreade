import { DEFAULT_FOLDER_ID, ReadingProgress } from "@/lib/drive";

const KEY_API = "hqread_drive_api_key";
const KEY_ROOT_FOLDER = "hqread_root_folder_id";
const KEY_PROGRESS = "hqread_reading_progress";

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

export function getSavedApiKey(): string {
  if (!isBrowser()) return "";
  return window.localStorage.getItem(KEY_API) || "";
}

export function saveApiKey(apiKey: string): void {
  if (!isBrowser()) return;
  const cleaned = apiKey.trim();
  if (cleaned) {
    window.localStorage.setItem(KEY_API, cleaned);
  } else {
    window.localStorage.removeItem(KEY_API);
  }
}

export function getSavedRootFolderId(): string {
  if (!isBrowser()) return DEFAULT_FOLDER_ID;
  return window.localStorage.getItem(KEY_ROOT_FOLDER) || DEFAULT_FOLDER_ID;
}

export function saveRootFolderId(folderId: string): void {
  if (!isBrowser()) return;
  const cleaned = folderId.trim();
  if (cleaned) {
    window.localStorage.setItem(KEY_ROOT_FOLDER, cleaned);
  } else {
    window.localStorage.removeItem(KEY_ROOT_FOLDER);
  }
}

export function getReadingProgressList(): ReadingProgress[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(KEY_PROGRESS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ReadingProgress[];
    if (!Array.isArray(parsed)) return [];
    return parsed.sort((a, b) => b.lastReadAt - a.lastReadAt);
  } catch {
    return [];
  }
}

export function getReadingProgressById(id: string): ReadingProgress | undefined {
  return getReadingProgressList().find((item) => item.id === id);
}

export function saveReadingProgress(entry: ReadingProgress): void {
  if (!isBrowser()) return;
  try {
    const list = getReadingProgressList().filter((item) => item.id !== entry.id);
    const updated = [entry, ...list].slice(0, 30);
    window.localStorage.setItem(KEY_PROGRESS, JSON.stringify(updated));
  } catch {
    // Ignore quota errors
  }
}

export function removeReadingProgress(id: string): void {
  if (!isBrowser()) return;
  try {
    const list = getReadingProgressList().filter((item) => item.id !== id);
    window.localStorage.setItem(KEY_PROGRESS, JSON.stringify(list));
  } catch {
    // Ignore storage errors
  }
}
