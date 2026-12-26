import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_FOLDER_ID, detectComicFormat, DriveItem } from "@/lib/drive";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3/files";

interface RawDriveFile extends DriveItem {
  shortcutDetails?: {
    targetId?: string;
    targetMimeType?: string;
  };
}

function resolveApiKey(request: NextRequest): string | null {
  const headerKey = request.headers.get("x-drive-api-key")?.trim();
  if (headerKey) return headerKey;
  const envKey = process.env.GOOGLE_DRIVE_API_KEY?.trim();
  return envKey || null;
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, "pt-BR", { numeric: true, sensitivity: "base" });
}

export async function GET(request: NextRequest) {
  const apiKey = resolveApiKey(request);
  const folderId =
    request.nextUrl.searchParams.get("folderId")?.trim() || DEFAULT_FOLDER_ID;

  if (!apiKey) {
    return NextResponse.json(
      {
        code: "MISSING_API_KEY",
        error:
          "Configure sua Google Drive API Key em .env.local (GOOGLE_DRIVE_API_KEY) ou nas configurações do app.",
        hasServerKey: false,
      },
      { status: 400 }
    );
  }

  try {
    // 1. Buscar metadados da pasta atual
    const metaUrl = new URL(`${DRIVE_API_BASE}/${encodeURIComponent(folderId)}`);
    metaUrl.searchParams.set("fields", "id,name,mimeType");
    metaUrl.searchParams.set("supportsAllDrives", "true");
    metaUrl.searchParams.set("key", apiKey);

    const metaRes = await fetch(metaUrl.toString(), {
      next: { revalidate: 300 },
    });

    if (!metaRes.ok) {
      const errorBody = await metaRes.json().catch(() => null);
      const message =
        errorBody?.error?.message ||
        `Não foi possível acessar a pasta (${metaRes.status}).`;
      return NextResponse.json(
        {
          code: metaRes.status === 403 ? "FORBIDDEN" : "DRIVE_ERROR",
          error: message,
          hasServerKey: Boolean(process.env.GOOGLE_DRIVE_API_KEY?.trim()),
        },
        { status: metaRes.status }
      );
    }

    const folderMeta = (await metaRes.json()) as { id: string; name: string };

    // 2. Listar TODAS as subpastas, atalhos e HQs (PDF, CBR e CBZ) dentro da pasta
    const folders: DriveItem[] = [];
    const files: DriveItem[] = [];
    const seenIds = new Set<string>();
    let pageToken: string | undefined;
    let pagesFetched = 0;

    do {
      const listUrl = new URL(DRIVE_API_BASE);
      const safeId = folderId.replace(/'/g, "\\'");
      const q = `'${safeId}' in parents and trashed = false`;
      listUrl.searchParams.set("q", q);
      listUrl.searchParams.set(
        "fields",
        "nextPageToken,files(id,name,mimeType,size,modifiedTime,hasThumbnail,shortcutDetails(targetId,targetMimeType))"
      );
      listUrl.searchParams.set("pageSize", "1000");
      listUrl.searchParams.set("supportsAllDrives", "true");
      listUrl.searchParams.set("includeItemsFromAllDrives", "true");
      listUrl.searchParams.set("key", apiKey);
      if (pageToken) {
        listUrl.searchParams.set("pageToken", pageToken);
      }

      const listRes = await fetch(listUrl.toString(), {
        next: { revalidate: 120 },
      });

      if (!listRes.ok) {
        const errorBody = await listRes.json().catch(() => null);
        return NextResponse.json(
          {
            code: "DRIVE_LIST_ERROR",
            error:
              errorBody?.error?.message ||
              "Erro ao listar arquivos da pasta do Google Drive.",
            hasServerKey: Boolean(process.env.GOOGLE_DRIVE_API_KEY?.trim()),
          },
          { status: listRes.status }
        );
      }

      const data = (await listRes.json()) as {
        nextPageToken?: string;
        files?: RawDriveFile[];
      };

      for (const raw of data.files || []) {
        const isShortcut =
          raw.mimeType === "application/vnd.google-apps.shortcut" &&
          raw.shortcutDetails?.targetId;

        const effectiveId = isShortcut
          ? raw.shortcutDetails!.targetId!
          : raw.id;
        const effectiveMime = isShortcut
          ? raw.shortcutDetails!.targetMimeType || raw.mimeType
          : raw.mimeType;

        if (seenIds.has(effectiveId)) continue;
        seenIds.add(effectiveId);

        if (effectiveMime === "application/vnd.google-apps.folder") {
          folders.push({
            id: effectiveId,
            name: raw.name,
            mimeType: effectiveMime,
            modifiedTime: raw.modifiedTime,
          });
        } else {
          const format = detectComicFormat(raw.name, effectiveMime);
          if (format) {
            files.push({
              id: effectiveId,
              name: raw.name,
              mimeType: effectiveMime,
              format,
              size: raw.size,
              modifiedTime: raw.modifiedTime,
              hasThumbnail: raw.hasThumbnail,
            });
          }
        }
      }

      pageToken = data.nextPageToken;
      pagesFetched += 1;
    } while (pageToken && pagesFetched < 30);

    folders.sort((a, b) => naturalCompare(a.name, b.name));
    files.sort((a, b) => naturalCompare(a.name, b.name));

    return NextResponse.json({
      folder: { id: folderMeta.id, name: folderMeta.name },
      folders,
      files,
      hasServerKey: Boolean(process.env.GOOGLE_DRIVE_API_KEY?.trim()),
    });
  } catch (err) {
    console.error("Erro na rota /api/drive/folder:", err);
    return NextResponse.json(
      {
        code: "NETWORK_ERROR",
        error: "Erro de conexão ao consultar o Google Drive.",
      },
      { status: 500 }
    );
  }
}
