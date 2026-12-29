import {
  ComicRating,
  DEFAULT_FOLDER_ID,
  DEFAULT_SAGAS_SHEET_ID,
  FavoriteItem,
  NextComicRef,
  ReadingProgress,
} from "@/lib/drive";
import type { SagaStatus } from "@/app/api/sagas/route";

const KEY_API = "hqread_drive_api_key";
const KEY_GEMINI_API = "hqread_gemini_api_key";
const KEY_ROOT_FOLDER = "hqread_root_folder_id";
const KEY_SAGAS_SHEET = "hqread_sagas_sheet_id";
const KEY_PROGRESS = "hqread_reading_progress";
const KEY_READ_IDS = "hqread_read_comic_ids";
const KEY_FAVORITES = "hqread_favorites";
const KEY_RATINGS = "hqread_comic_ratings";
const KEY_SAGA_OVERRIDES = "hqread_saga_status_overrides";
const KEY_SAGA_RATINGS = "hqread_saga_rating_overrides";
const KEY_READER_MODE = "hqread_reader_mode";
const KEY_SYNC_CODE = "hqread_cloud_sync_code";
const KEY_SYNC_UPDATED_AT = "hqread_cloud_sync_updated_at";

export type ReaderMode = "book" | "panel" | "bubble" | "scroll";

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

export function getSavedGeminiKey(): string {
  if (!isBrowser()) return "";
  return window.localStorage.getItem(KEY_GEMINI_API) || "";
}

export function saveGeminiKey(apiKey: string): void {
  if (!isBrowser()) return;
  const cleaned = apiKey.trim();
  if (cleaned) {
    window.localStorage.setItem(KEY_GEMINI_API, cleaned);
  } else {
    window.localStorage.removeItem(KEY_GEMINI_API);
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

export function getSavedSagasSheetId(): string {
  if (!isBrowser()) return DEFAULT_SAGAS_SHEET_ID;
  return window.localStorage.getItem(KEY_SAGAS_SHEET) || DEFAULT_SAGAS_SHEET_ID;
}

export function saveSagasSheetId(sheetId: string): void {
  if (!isBrowser()) return;
  const cleaned = sheetId.trim();
  if (cleaned) {
    window.localStorage.setItem(KEY_SAGAS_SHEET, cleaned);
  } else {
    window.localStorage.removeItem(KEY_SAGAS_SHEET);
  }
}

export function getSavedReaderMode(): ReaderMode {
  if (!isBrowser()) return "book";
  const val = window.localStorage.getItem(KEY_READER_MODE);
  if (val === "scroll" || val === "panel" || val === "bubble") return val;
  return "book";
}

export function saveReaderMode(mode: ReaderMode): void {
  if (!isBrowser()) return;
  window.localStorage.setItem(KEY_READER_MODE, mode);
}

/* ==================== PROGRESSO DE LEITURA ==================== */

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
    const updated = [entry, ...list].slice(0, 40);
    window.localStorage.setItem(KEY_PROGRESS, JSON.stringify(updated));
    scheduleCloudSyncPush();
  } catch {
    // Ignore quota errors
  }
}

export function removeReadingProgress(id: string): void {
  if (!isBrowser()) return;
  try {
    const list = getReadingProgressList().filter((item) => item.id !== id);
    window.localStorage.setItem(KEY_PROGRESS, JSON.stringify(list));
    scheduleCloudSyncPush();
  } catch {
    // Ignore storage errors
  }
}

/**
 * Marca uma HQ como concluída e, se houver uma próxima edição na sequência da pasta,
 * promove automaticamente a próxima edição para o topo de "Continuar lendo".
 */
export function markComicCompletedAndQueueNext(
  finishedId: string,
  finishedTitle: string,
  nextComic?: NextComicRef | null
): void {
  if (!isBrowser()) return;

  markComicAsRead(finishedId, true);

  if (nextComic) {
    // Remover a edição recém-terminada da fila ativa e colocar a próxima no topo
    const filtered = getReadingProgressList().filter(
      (item) => item.id !== finishedId && item.id !== nextComic.id
    );

    const nextEntry: ReadingProgress = {
      id: nextComic.id,
      title: nextComic.title,
      source: "drive",
      format: nextComic.format,
      fileSize: nextComic.fileSize,
      currentPage: 1,
      totalPages: 0,
      lastReadAt: Date.now(),
      hasThumbnail: nextComic.hasThumbnail,
      folderId: nextComic.folderId,
      folderName: nextComic.folderName,
      completed: false,
      upNextFrom: finishedTitle,
    };

    try {
      window.localStorage.setItem(
        KEY_PROGRESS,
        JSON.stringify([nextEntry, ...filtered].slice(0, 40))
      );
    } catch {
      // Ignore storage errors
    }
  } else {
    // Se era a última edição da pasta, apenas marca completed = true
    const list = getReadingProgressList().map((item) =>
      item.id === finishedId ? { ...item, completed: true } : item
    );
    try {
      window.localStorage.setItem(KEY_PROGRESS, JSON.stringify(list));
    } catch {
      // Ignore storage errors
    }
  }
  scheduleCloudSyncPush();
}

/* ==================== HQs LIDAS ==================== */

export function getReadComicIds(): string[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(KEY_READ_IDS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as string[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function markComicAsRead(id: string, isRead: boolean): string[] {
  if (!isBrowser()) return [];
  const set = new Set(getReadComicIds());
  if (isRead) {
    set.add(id);
  } else {
    set.delete(id);
  }
  const updated = Array.from(set);
  try {
    window.localStorage.setItem(KEY_READ_IDS, JSON.stringify(updated));
    scheduleCloudSyncPush();
  } catch {
    // Ignore
  }
  return updated;
}

/* ==================== FAVORITOS ==================== */

export function getFavorites(): FavoriteItem[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(KEY_FAVORITES);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as FavoriteItem[];
    if (!Array.isArray(parsed)) return [];
    return parsed.sort((a, b) => b.addedAt - a.addedAt);
  } catch {
    return [];
  }
}

export function toggleFavorite(item: Omit<FavoriteItem, "addedAt">): FavoriteItem[] {
  if (!isBrowser()) return [];
  const current = getFavorites();
  const exists = current.some((f) => f.id === item.id);
  const updated = exists
    ? current.filter((f) => f.id !== item.id)
    : [{ ...item, addedAt: Date.now() }, ...current];

  try {
    window.localStorage.setItem(KEY_FAVORITES, JSON.stringify(updated));
    scheduleCloudSyncPush();
  } catch {
    // Ignore
  }
  return updated;
}

/* ==================== STATUS LOCAL DAS SAGAS ==================== */

export function getSagaStatusOverrides(
  fileId: string
): Record<string, SagaStatus> {
  if (!isBrowser()) return {};
  try {
    const raw = window.localStorage.getItem(`${KEY_SAGA_OVERRIDES}:${fileId}`);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, SagaStatus>;
  } catch {
    return {};
  }
}

export function saveSagaStatusOverride(
  fileId: string,
  issueKey: string,
  status: SagaStatus
): Record<string, SagaStatus> {
  if (!isBrowser()) return {};
  const current = getSagaStatusOverrides(fileId);
  const updated = { ...current, [issueKey]: status };
  try {
    window.localStorage.setItem(
      `${KEY_SAGA_OVERRIDES}:${fileId}`,
      JSON.stringify(updated)
    );
    scheduleCloudSyncPush();
  } catch {
    // Ignore
  }
  return updated;
}

export function clearSagaStatusOverrides(fileId: string): void {
  if (!isBrowser()) return;
  window.localStorage.removeItem(`${KEY_SAGA_OVERRIDES}:${fileId}`);
}

/* ==================== NOTAS (0-10) DAS HQs ==================== */

export function getComicRatings(): ComicRating[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(KEY_RATINGS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ComicRating[];
    if (!Array.isArray(parsed)) return [];
    return parsed.sort((a, b) => b.ratedAt - a.ratedAt);
  } catch {
    return [];
  }
}

export function getComicRatingById(id: string): ComicRating | undefined {
  return getComicRatings().find((r) => r.id === id);
}

export function saveComicRating(entry: ComicRating): ComicRating[] {
  if (!isBrowser()) return [];
  const clampedScore = Math.max(0, Math.min(10, Math.round(entry.score)));
  const cleanedNote = entry.note?.trim() || undefined;
  const list = getComicRatings().filter((r) => r.id !== entry.id);
  const updated: ComicRating[] = [
    { ...entry, score: clampedScore, note: cleanedNote, ratedAt: Date.now() },
    ...list,
  ];
  try {
    window.localStorage.setItem(KEY_RATINGS, JSON.stringify(updated));
    scheduleCloudSyncPush();
  } catch {
    // Ignore
  }
  return updated;
}

export function removeComicRating(id: string): ComicRating[] {
  if (!isBrowser()) return [];
  const updated = getComicRatings().filter((r) => r.id !== id);
  try {
    window.localStorage.setItem(KEY_RATINGS, JSON.stringify(updated));
    scheduleCloudSyncPush();
  } catch {
    // Ignore
  }
  return updated;
}

/* ==================== NOTAS LOCAIS NAS SAGAS ==================== */

export function getSagaRatingOverrides(
  fileId: string
): Record<string, number> {
  if (!isBrowser()) return {};
  try {
    const raw = window.localStorage.getItem(`${KEY_SAGA_RATINGS}:${fileId}`);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, number>;
  } catch {
    return {};
  }
}

export function saveSagaRatingOverride(
  fileId: string,
  issueKey: string,
  score: number
): Record<string, number> {
  if (!isBrowser()) return {};
  const current = getSagaRatingOverrides(fileId);
  const clamped = Math.max(0, Math.min(10, Math.round(score)));
  const updated = { ...current, [issueKey]: clamped };
  try {
    window.localStorage.setItem(
      `${KEY_SAGA_RATINGS}:${fileId}`,
      JSON.stringify(updated)
    );
    scheduleCloudSyncPush();
  } catch {
    // Ignore
  }
  return updated;
}

export function clearSagaRatingOverrides(fileId: string): void {
  if (!isBrowser()) return;
  window.localStorage.removeItem(`${KEY_SAGA_RATINGS}:${fileId}`);
}

/* ==================== CACHE PERSISTENTE DE BALÕES E QUADROS IA ==================== */

const KEY_AI_PAGE_INDEX = "hqread_ai_page_index_v7";
const KEY_AI_PAGE_PREFIX = "hqread_ai_page_v7:";
const MAX_CACHED_AI_COMICS = 12;

export interface CachedAiBubble {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  kind?: "speech" | "thought" | "narration" | "shout";
  shape?:
    | "oval"
    | "rounded_rect"
    | "cloud"
    | "burst"
    | "wavy"
    | "caption"
    | "floating_text";
  bgColor?: string;
  textColor?: string;
  borderColor?: string;
  tailPoint?: { x: number; y: number };
  index: number;
}

export interface CachedAiPanel {
  x: number;
  y: number;
  w: number;
  h: number;
  index: number;
}

export interface CachedAiPageData {
  bubbles: CachedAiBubble[];
  panels: CachedAiPanel[];
}

function getAiCacheBucketKey(comicId: string, translateToPt: boolean): string {
  return `${comicId}:${translateToPt ? "pt" : "orig"}`;
}

function loadComicAiPageMap(
  comicId: string,
  translateToPt: boolean
): Record<string, CachedAiPageData> {
  if (!isBrowser()) return {};
  try {
    const raw = window.localStorage.getItem(
      `${KEY_AI_PAGE_PREFIX}${getAiCacheBucketKey(comicId, translateToPt)}`
    );
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedAiPageData>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function getCachedAiPage(
  comicId: string,
  pageNumber: number,
  translateToPt: boolean
): CachedAiPageData | null {
  const map = loadComicAiPageMap(comicId, translateToPt);
  const entry = map[String(pageNumber)];
  if (!entry || !Array.isArray(entry.bubbles)) return null;
  return {
    bubbles: entry.bubbles,
    panels: Array.isArray(entry.panels) ? entry.panels : [],
  };
}

export function getCachedAiPageNumbers(
  comicId: string,
  translateToPt: boolean
): number[] {
  const map = loadComicAiPageMap(comicId, translateToPt);
  return Object.keys(map)
    .map((k) => Number(k))
    .filter((n) => Number.isFinite(n) && n > 0);
}

export function saveCachedAiPage(
  comicId: string,
  pageNumber: number,
  translateToPt: boolean,
  data: CachedAiPageData
): void {
  if (!isBrowser()) return;
  const bucketKey = getAiCacheBucketKey(comicId, translateToPt);
  const storageKey = `${KEY_AI_PAGE_PREFIX}${bucketKey}`;

  try {
    const map = loadComicAiPageMap(comicId, translateToPt);
    map[String(pageNumber)] = data;
    window.localStorage.setItem(storageKey, JSON.stringify(map));

    // LRU: manter no máximo os últimos 12 quadrinhos em cache
    const idxRaw = window.localStorage.getItem(KEY_AI_PAGE_INDEX);
    const prevIdx: string[] = idxRaw ? (JSON.parse(idxRaw) as string[]) : [];
    const nextIdx = [bucketKey, ...prevIdx.filter((k) => k !== bucketKey)];
    while (nextIdx.length > MAX_CACHED_AI_COMICS) {
      const evicted = nextIdx.pop();
      if (evicted) {
        window.localStorage.removeItem(`${KEY_AI_PAGE_PREFIX}${evicted}`);
      }
    }
    window.localStorage.setItem(KEY_AI_PAGE_INDEX, JSON.stringify(nextIdx));
  } catch {
    try {
      const idxRaw = window.localStorage.getItem(KEY_AI_PAGE_INDEX);
      const prevIdx: string[] = idxRaw ? (JSON.parse(idxRaw) as string[]) : [];
      const oldest = prevIdx.pop();
      if (oldest) {
        window.localStorage.removeItem(`${KEY_AI_PAGE_PREFIX}${oldest}`);
        window.localStorage.setItem(KEY_AI_PAGE_INDEX, JSON.stringify(prevIdx));
      }
    } catch {
      // Ignore
    }
  }
}

/* ==================== SAGAS CRIADAS COM IA (LOCAL) ==================== */

const KEY_CUSTOM_AI_SAGAS = "hqread_custom_ai_sagas_v1";

export interface CustomAiSaga {
  id: string;
  title: string;
  description: string;
  year: string;
  acts: string[];
  issues: {
    order: number;
    act: string;
    series: string;
    issue: string;
    arc: string;
    status: SagaStatus;
    rating?: number;
    notes: string;
    type: "Principal" | "Opcional";
  }[];
  createdAt: number;
}

export function getCustomAiSagas(): CustomAiSaga[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(KEY_CUSTOM_AI_SAGAS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CustomAiSaga[];
    return Array.isArray(parsed)
      ? parsed.sort((a, b) => b.createdAt - a.createdAt)
      : [];
  } catch {
    return [];
  }
}

export function saveCustomAiSaga(saga: CustomAiSaga): CustomAiSaga[] {
  if (!isBrowser()) return [];
  const current = getCustomAiSagas().filter((s) => s.id !== saga.id);
  const updated = [saga, ...current];
  try {
    window.localStorage.setItem(KEY_CUSTOM_AI_SAGAS, JSON.stringify(updated));
    scheduleCloudSyncPush();
  } catch {
    // Ignore
  }
  return updated;
}

export function deleteCustomAiSaga(sagaId: string): CustomAiSaga[] {
  if (!isBrowser()) return [];
  const updated = getCustomAiSagas().filter((s) => s.id !== sagaId);
  try {
    window.localStorage.setItem(KEY_CUSTOM_AI_SAGAS, JSON.stringify(updated));
    clearSagaStatusOverrides(sagaId);
    clearSagaRatingOverrides(sagaId);
    scheduleCloudSyncPush();
  } catch {
    // Ignore
  }
  return updated;
}

/* ==================== DIÁRIO DE LEITURA / RESUMOS IA ==================== */

const KEY_COMIC_SUMMARIES = "hqread_comic_summaries_v1";

export interface SavedComicSummary {
  id: string;
  title: string;
  synopsis: string;
  highlights: string[];
  characters: string[];
  hook: string;
  recommendations: {
    series: string;
    issue: string;
    reason: string;
  }[];
  createdAt: number;
}

export function getComicSummaries(): SavedComicSummary[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(KEY_COMIC_SUMMARIES);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedComicSummary[];
    return Array.isArray(parsed)
      ? parsed.sort((a, b) => b.createdAt - a.createdAt)
      : [];
  } catch {
    return [];
  }
}

export function getComicSummaryById(id: string): SavedComicSummary | undefined {
  return getComicSummaries().find((s) => s.id === id);
}

export function saveComicSummary(
  entry: SavedComicSummary
): SavedComicSummary[] {
  if (!isBrowser()) return [];
  const current = getComicSummaries().filter((s) => s.id !== entry.id);
  const updated = [entry, ...current].slice(0, 120);
  try {
    window.localStorage.setItem(KEY_COMIC_SUMMARIES, JSON.stringify(updated));
    scheduleCloudSyncPush();
  } catch {
    // Ignore
  }
  return updated;
}

export function deleteComicSummary(id: string): SavedComicSummary[] {
  if (!isBrowser()) return [];
  const updated = getComicSummaries().filter((s) => s.id !== id);
  try {
    window.localStorage.setItem(KEY_COMIC_SUMMARIES, JSON.stringify(updated));
    scheduleCloudSyncPush();
  } catch {
    // Ignore
  }
  return updated;
}

/* ==================== BACKUP / RESTAURAÇÃO JSON (SEM BANCO) ==================== */

export function exportAllUserDataJson(): string {
  if (!isBrowser()) return "{}";
  const snapshot: Record<string, string | null> = {};
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i);
    if (!k) continue;
    // Exportar apenas dados do usuário (sem chaves de API privadas nem cache descartável de páginas)
    if (
      k === KEY_PROGRESS ||
      k === KEY_READ_IDS ||
      k === KEY_FAVORITES ||
      k === KEY_RATINGS ||
      k === KEY_CUSTOM_AI_SAGAS ||
      k === KEY_COMIC_SUMMARIES ||
      k.startsWith(`${KEY_SAGA_OVERRIDES}:`) ||
      k.startsWith(`${KEY_SAGA_RATINGS}:`)
    ) {
      snapshot[k] = window.localStorage.getItem(k);
    }
  }
  return JSON.stringify(
    {
      app: "HqRead",
      version: 1,
      exportedAt: new Date().toISOString(),
      data: snapshot,
    },
    null,
    2
  );
}

export function importAllUserDataJson(rawJson: string): {
  ok: boolean;
  restoredKeys: number;
  error?: string;
} {
  if (!isBrowser()) return { ok: false, restoredKeys: 0, error: "Ambiente inválido." };
  try {
    const parsed = JSON.parse(rawJson) as {
      app?: string;
      data?: Record<string, string | null>;
    };
    if (!parsed || parsed.app !== "HqRead" || !parsed.data) {
      return {
        ok: false,
        restoredKeys: 0,
        error: "Arquivo de backup inválido para o HqRead.",
      };
    }

    let restored = 0;
    for (const [k, v] of Object.entries(parsed.data)) {
      if (typeof v === "string" && k.startsWith("hqread_")) {
        window.localStorage.setItem(k, v);
        restored++;
      }
    }
    return { ok: true, restoredKeys: restored };
  } catch {
    return {
      ok: false,
      restoredKeys: 0,
      error: "Não foi possível ler o JSON de backup.",
    };
  }
}

/* ==================== SINCRONIZAÇÃO NA NUVEM (UPSTASH REDIS) ==================== */

let syncPushTimer: ReturnType<typeof setTimeout> | null = null;

export function getSavedSyncCode(): string {
  if (!isBrowser()) return "";
  return window.localStorage.getItem(KEY_SYNC_CODE) || "";
}

export function saveSyncCode(code: string): void {
  if (!isBrowser()) return;
  const cleaned = code.trim();
  if (cleaned) {
    window.localStorage.setItem(KEY_SYNC_CODE, cleaned);
  } else {
    window.localStorage.removeItem(KEY_SYNC_CODE);
  }
}

export function getLocalSyncUpdatedAt(): number {
  if (!isBrowser()) return 0;
  return Number(window.localStorage.getItem(KEY_SYNC_UPDATED_AT) || 0);
}

function collectSyncableSnapshot(): Record<string, string | null> {
  const snapshot: Record<string, string | null> = {};
  if (!isBrowser()) return snapshot;
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i);
    if (!k) continue;
    if (
      k === KEY_PROGRESS ||
      k === KEY_READ_IDS ||
      k === KEY_FAVORITES ||
      k === KEY_RATINGS ||
      k === KEY_CUSTOM_AI_SAGAS ||
      k === KEY_COMIC_SUMMARIES ||
      k.startsWith(`${KEY_SAGA_OVERRIDES}:`) ||
      k.startsWith(`${KEY_SAGA_RATINGS}:`)
    ) {
      snapshot[k] = window.localStorage.getItem(k);
    }
  }
  return snapshot;
}

export async function pushCloudSyncNow(codeOverride?: string): Promise<{
  ok: boolean;
  updatedAt?: number;
  error?: string;
}> {
  if (!isBrowser()) return { ok: false, error: "Ambiente inválido." };
  const code = (codeOverride ?? getSavedSyncCode()).trim();
  if (code.length < 3) return { ok: false, error: "Código de sincronização não definido." };

  const updatedAt = getLocalSyncUpdatedAt() || Date.now();
  window.localStorage.setItem(KEY_SYNC_UPDATED_AT, String(updatedAt));

  try {
    const res = await fetch("/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        updatedAt,
        data: collectSyncableSnapshot(),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      return { ok: false, error: json.error || "Erro ao enviar para a nuvem." };
    }
    window.dispatchEvent(
      new CustomEvent("hqread-sync-updated", {
        detail: { status: "synced", updatedAt },
      })
    );
    return { ok: true, updatedAt };
  } catch {
    return { ok: false, error: "Falha de conexão na sincronização." };
  }
}

export function scheduleCloudSyncPush(): void {
  if (!isBrowser()) return;
  const now = Date.now();
  window.localStorage.setItem(KEY_SYNC_UPDATED_AT, String(now));

  const code = getSavedSyncCode();
  if (code.length < 3) return;

  if (syncPushTimer) clearTimeout(syncPushTimer);
  syncPushTimer = setTimeout(() => {
    syncPushTimer = null;
    pushCloudSyncNow(code);
  }, 1500);
}

export async function syncWithCloudNow(codeOverride?: string): Promise<{
  ok: boolean;
  action?: "pulled" | "pushed" | "up-to-date";
  updatedAt?: number;
  error?: string;
}> {
  if (!isBrowser()) return { ok: false, error: "Ambiente inválido." };
  const code = (codeOverride ?? getSavedSyncCode()).trim();
  if (code.length < 3) {
    return {
      ok: false,
      error: "Informe um código pessoal com pelo menos 3 caracteres.",
    };
  }

  try {
    const res = await fetch(`/api/sync?code=${encodeURIComponent(code)}`, {
      cache: "no-store",
    });
    const json = (await res.json()) as {
      exists?: boolean;
      updatedAt?: number;
      data?: Record<string, string | null> | null;
      error?: string;
    };

    if (!res.ok) {
      return { ok: false, error: json.error || "Erro ao sincronizar." };
    }

    const localUpdatedAt = getLocalSyncUpdatedAt();
    const cloudUpdatedAt = Number(json.updatedAt || 0);

    // Se a nuvem tem dados mais recentes, puxa e aplica localmente!
    if (json.exists && json.data && cloudUpdatedAt > localUpdatedAt) {
      for (const [k, v] of Object.entries(json.data)) {
        if (k.startsWith("hqread_") && !k.includes("api_key")) {
          if (typeof v === "string") {
            window.localStorage.setItem(k, v);
          } else if (v === null) {
            window.localStorage.removeItem(k);
          }
        }
      }
      window.localStorage.setItem(KEY_SYNC_UPDATED_AT, String(cloudUpdatedAt));
      window.dispatchEvent(
        new CustomEvent("hqread-sync-updated", {
          detail: { status: "synced", updatedAt: cloudUpdatedAt },
        })
      );
      return { ok: true, action: "pulled", updatedAt: cloudUpdatedAt };
    }

    // Se local é mais recente ou nuvem ainda está vazia, envia local para a nuvem!
    if (!json.exists || localUpdatedAt > cloudUpdatedAt) {
      const pushed = await pushCloudSyncNow(code);
      if (!pushed.ok) return pushed;
      return { ok: true, action: "pushed", updatedAt: pushed.updatedAt };
    }

    return { ok: true, action: "up-to-date", updatedAt: cloudUpdatedAt };
  } catch {
    return { ok: false, error: "Falha de conexão com a nuvem." };
  }
}
