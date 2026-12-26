export const DEFAULT_FOLDER_ID =
  process.env.NEXT_PUBLIC_DEFAULT_DRIVE_FOLDER_ID ||
  "1wE5ePfzZkIHa-RADBEpkB_FWAJowI2K6";

export const DEFAULT_SAGAS_SHEET_ID =
  process.env.NEXT_PUBLIC_DEFAULT_SAGAS_SHEET_ID ||
  "1ZICagg4oeYOseHw2jeSxTbmF_nJFnYYn";

export type ComicFormat = "pdf" | "cbr" | "cbz";

export interface DriveFolderMeta {
  id: string;
  name: string;
}

export interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  format?: ComicFormat;
  size?: string;
  modifiedTime?: string;
  hasThumbnail?: boolean;
}

export interface DriveFolderResponse {
  folder: DriveFolderMeta;
  folders: DriveItem[];
  files: DriveItem[];
  hasServerKey: boolean;
}

export interface NextComicRef {
  id: string;
  title: string;
  format: ComicFormat;
  fileSize?: number;
  hasThumbnail?: boolean;
  folderId?: string;
  folderName?: string;
}

export interface ReadingProgress {
  id: string;
  title: string;
  source: "drive" | "local" | "offline";
  format?: ComicFormat;
  fileSize?: number;
  currentPage: number;
  totalPages: number;
  lastReadAt: number;
  hasThumbnail?: boolean;
  folderId?: string;
  folderName?: string;
  completed?: boolean;
  /** Quando o usuário conclui a edição anterior, a próxima entra na fila com esse rótulo */
  upNextFrom?: string;
}

export interface FavoriteItem {
  id: string;
  name: string;
  type: "folder" | "file";
  format?: ComicFormat;
  size?: string;
  hasThumbnail?: boolean;
  folderId?: string;
  addedAt: number;
}

export interface ComicRating {
  id: string;
  title: string;
  score: number; // 0 a 10
  note?: string;
  ratedAt: number;
  format?: ComicFormat;
  hasThumbnail?: boolean;
  folderId?: string;
}

export function detectComicFormat(
  filename: string,
  mimeType?: string
): ComicFormat | null {
  const lower = filename.toLowerCase().trim();
  if (lower.endsWith(".cbr")) return "cbr";
  if (lower.endsWith(".cbz")) return "cbz";
  if (lower.endsWith(".pdf")) return "pdf";

  const mime = (mimeType || "").toLowerCase();
  if (mime === "application/pdf") return "pdf";
  if (
    mime === "application/x-cbr" ||
    mime === "application/vnd.comicbook-rar" ||
    mime === "application/x-rar-compressed" ||
    mime === "application/vnd.rar"
  ) {
    return "cbr";
  }
  if (
    mime === "application/x-cbz" ||
    mime === "application/vnd.comicbook+zip"
  ) {
    return "cbz";
  }

  return null;
}

/**
 * Extrai o ID de uma pasta do Google Drive a partir de uma URL ou de um ID direto.
 */
export function extractDriveFolderId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch?.[1]) {
    return folderMatch[1];
  }

  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (queryMatch?.[1]) {
    return queryMatch[1];
  }

  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Extrai o ID de uma planilha do Google Sheets ou arquivo do Drive.
 */
export function extractGoogleSheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const sheetMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (sheetMatch?.[1]) {
    return sheetMatch[1];
  }

  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (queryMatch?.[1]) {
    return queryMatch[1];
  }

  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

export function cleanComicTitle(name: string): string {
  return name
    .replace(/\.(pdf|cbr|cbz)$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function formatFileSize(bytes?: string | number): string {
  if (bytes === undefined || bytes === null || bytes === "") return "";
  const num = typeof bytes === "string" ? Number(bytes) : bytes;
  if (!Number.isFinite(num) || num <= 0) return "";

  const units = ["B", "KB", "MB", "GB"];
  let value = num;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }

  return `${value.toFixed(unitIndex >= 2 ? 1 : 0)} ${units[unitIndex]}`;
}
