export const DEFAULT_FOLDER_ID =
  process.env.NEXT_PUBLIC_DEFAULT_DRIVE_FOLDER_ID ||
  "1wE5ePfzZkIHa-RADBEpkB_FWAJowI2K6";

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

export interface ReadingProgress {
  id: string;
  title: string;
  source: "drive" | "local";
  format?: ComicFormat;
  fileSize?: number;
  currentPage: number;
  totalPages: number;
  lastReadAt: number;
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

  // Padrão: /folders/<ID>
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch?.[1]) {
    return folderMatch[1];
  }

  // Padrão: ?id=<ID> ou &id=<ID>
  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (queryMatch?.[1]) {
    return queryMatch[1];
  }

  // ID puro do Google Drive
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
