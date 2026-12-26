import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_FOLDER_ID, detectComicFormat, DriveItem } from "@/lib/drive";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3/files";

export interface SearchResultFolder extends DriveItem {
  parentName?: string;
}

function resolveApiKey(request: NextRequest): string | null {
  const headerKey = request.headers.get("x-drive-api-key")?.trim();
  if (headerKey) return headerKey;
  const envKey = process.env.GOOGLE_DRIVE_API_KEY?.trim();
  return envKey || null;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

async function listDirectChildren(
  folderId: string,
  apiKey: string
): Promise<DriveItem[]> {
  const items: DriveItem[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  do {
    const url = new URL(DRIVE_API_BASE);
    const safeId = folderId.replace(/'/g, "\\'");
    url.searchParams.set("q", `'${safeId}' in parents and trashed = false`);
    url.searchParams.set(
      "fields",
      "nextPageToken,files(id,name,mimeType,size,hasThumbnail)"
    );
    url.searchParams.set("pageSize", "1000");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    url.searchParams.set("key", apiKey);
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const res = await fetch(url.toString(), { next: { revalidate: 600 } });
    if (!res.ok) break;

    const data = (await res.json()) as {
      nextPageToken?: string;
      files?: DriveItem[];
    };
    if (data.files) items.push(...data.files);

    pageToken = data.nextPageToken;
    pages += 1;
  } while (pageToken && pages < 20);

  return items;
}

export async function GET(request: NextRequest) {
  const apiKey = resolveApiKey(request);
  const query = request.nextUrl.searchParams.get("q")?.trim() || "";
  const rootFolderId =
    request.nextUrl.searchParams.get("rootFolderId")?.trim() ||
    DEFAULT_FOLDER_ID;

  if (!apiKey) {
    return NextResponse.json(
      { error: "Google Drive API Key não configurada." },
      { status: 400 }
    );
  }

  try {
    // Indexar nível 1 e nível 2 da biblioteca (ex: MARVEL DRIVE + MARVEL INDIVIDUAL = ~221 pastas)
    const rootChildren = await listDirectChildren(rootFolderId, apiKey);
    const allFolders: SearchResultFolder[] = [];
    const allFiles: DriveItem[] = [];

    const topFolders = rootChildren.filter(
      (item) => item.mimeType === "application/vnd.google-apps.folder"
    );

    for (const item of rootChildren) {
      if (item.mimeType === "application/vnd.google-apps.folder") {
        allFolders.push({ ...item, parentName: "Raiz" });
      } else {
        const format = detectComicFormat(item.name, item.mimeType);
        if (format) allFiles.push({ ...item, format });
      }
    }

    // Buscar em paralelo os filhos das pastas de nível 1 (até 10 pastas principais)
    const nestedLists = await Promise.all(
      topFolders.slice(0, 10).map(async (parent) => ({
        parentName: parent.name,
        children: await listDirectChildren(parent.id, apiKey),
      }))
    );

    for (const group of nestedLists) {
      for (const item of group.children) {
        if (item.mimeType === "application/vnd.google-apps.folder") {
          allFolders.push({ ...item, parentName: group.parentName });
        } else {
          const format = detectComicFormat(item.name, item.mimeType);
          if (format) allFiles.push({ ...item, format });
        }
      }
    }

    const normQ = normalizeText(query);
    const terms = normQ.split(/\s+/).filter(Boolean);

    const matchesQuery = (name: string) => {
      if (terms.length === 0) return true;
      const normName = normalizeText(name);
      return terms.every((t) => normName.includes(t));
    };

    const matchedFolders = allFolders
      .filter((f) => matchesQuery(f.name))
      .sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR", {
          numeric: true,
          sensitivity: "base",
        })
      );

    const matchedFiles = allFiles
      .filter((f) => matchesQuery(f.name))
      .sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR", {
          numeric: true,
          sensitivity: "base",
        })
      );

    return NextResponse.json({
      query,
      totalIndexedFolders: allFolders.length,
      folders: matchedFolders.slice(0, 80),
      files: matchedFiles.slice(0, 80),
    });
  } catch (err) {
    console.error("Erro na rota /api/drive/search:", err);
    return NextResponse.json(
      { error: "Erro ao buscar na biblioteca do Google Drive." },
      { status: 500 }
    );
  }
}
