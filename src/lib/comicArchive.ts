import JSZip from "jszip";

export interface ExtractedComicPage {
  name: string;
  url: string;
}

const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

function isComicImagePath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  if (
    normalized.startsWith("__MACOSX/") ||
    normalized.includes("/__MACOSX/") ||
    normalized.split("/").some((part) => part.startsWith("."))
  ) {
    return false;
  }
  return IMAGE_EXT_REGEX.test(normalized);
}

function guessImageMime(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".bmp")) return "image/bmp";
  return "image/jpeg";
}

function naturalSort(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

function isZipSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  );
}

function isRarSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x72 &&
    bytes[3] === 0x21
  );
}

async function extractZipPages(buffer: ArrayBuffer): Promise<ExtractedComicPage[]> {
  const zip = await JSZip.loadAsync(buffer);
  const imageEntries: { name: string; file: JSZip.JSZipObject }[] = [];

  zip.forEach((relativePath, file) => {
    if (!file.dir && isComicImagePath(relativePath)) {
      imageEntries.push({ name: relativePath, file });
    }
  });

  imageEntries.sort((a, b) => naturalSort(a.name, b.name));

  const pages: ExtractedComicPage[] = [];
  for (const entry of imageEntries) {
    const data = await entry.file.async("uint8array");
    const safeBytes = new Uint8Array(data.byteLength);
    safeBytes.set(data);
    const blob = new Blob([safeBytes], { type: guessImageMime(entry.name) });
    pages.push({
      name: entry.name,
      url: URL.createObjectURL(blob),
    });
  }

  return pages;
}

async function extractRarPages(buffer: ArrayBuffer): Promise<ExtractedComicPage[]> {
  const [{ createExtractorFromData }, wasmRes] = await Promise.all([
    import("node-unrar-js"),
    fetch("/unrar.wasm"),
  ]);

  if (!wasmRes.ok) {
    throw new Error("Não foi possível carregar o módulo unrar.wasm.");
  }

  const wasmBinary = await wasmRes.arrayBuffer();
  const extractor = await createExtractorFromData({
    wasmBinary,
    data: buffer,
  });

  const extracted = extractor.extract();
  const imageFiles: { name: string; data: Uint8Array }[] = [];

  for (const file of extracted.files) {
    if (
      !file.fileHeader.flags.directory &&
      file.extraction &&
      isComicImagePath(file.fileHeader.name)
    ) {
      imageFiles.push({
        name: file.fileHeader.name,
        data: file.extraction,
      });
    }
  }

  imageFiles.sort((a, b) => naturalSort(a.name, b.name));

  return imageFiles.map((item) => {
    const safeBytes = new Uint8Array(item.data.byteLength);
    safeBytes.set(item.data);
    const blob = new Blob([safeBytes], { type: guessImageMime(item.name) });
    return {
      name: item.name,
      url: URL.createObjectURL(blob),
    };
  });
}

/**
 * Extrai páginas de imagem de um arquivo CBR (RAR) ou CBZ (ZIP).
 * Detecta automaticamente pela assinatura binária (magic bytes),
 * funcionando mesmo se um arquivo ZIP estiver renomeado como .cbr ou vice-versa.
 */
export async function extractComicArchive(
  buffer: ArrayBuffer,
  hintFormat: "cbr" | "cbz"
): Promise<ExtractedComicPage[]> {
  const bytes = new Uint8Array(buffer);

  if (isZipSignature(bytes)) {
    return extractZipPages(buffer);
  }
  if (isRarSignature(bytes)) {
    return extractRarPages(buffer);
  }

  // Fallback pelo formato sugerido pela extensão
  if (hintFormat === "cbz") {
    return extractZipPages(buffer);
  }
  return extractRarPages(buffer);
}

export async function fetchWithProgress(
  url: string,
  headers: HeadersInit | undefined,
  onProgress?: (percent: number | null) => void,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const res = await fetch(url, { headers, signal });
  if (!res.ok) {
    throw new Error(`Falha ao baixar HQ (HTTP ${res.status}).`);
  }

  const total = Number(res.headers.get("content-length") || 0);
  if (!res.body || !total) {
    const buf = await res.arrayBuffer();
    onProgress?.(100);
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.(Math.min(100, Math.round((loaded / total) * 100)));
    }
  }

  const combined = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined.buffer;
}
