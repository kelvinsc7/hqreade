import { NextRequest, NextResponse } from "next/server";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3/files";

function resolveApiKey(request: NextRequest): string | null {
  const headerKey = request.headers.get("x-drive-api-key")?.trim();
  if (headerKey) return headerKey;
  const queryKey = request.nextUrl.searchParams.get("apiKey")?.trim();
  if (queryKey) return queryKey;
  const envKey = process.env.GOOGLE_DRIVE_API_KEY?.trim();
  return envKey || null;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ fileId: string }> }
) {
  const { fileId } = await context.params;
  const apiKey = resolveApiKey(request);

  if (!apiKey) {
    return new NextResponse(null, { status: 400 });
  }

  try {
    const metaUrl = `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?fields=thumbnailLink&supportsAllDrives=true&key=${encodeURIComponent(apiKey)}`;
    const metaRes = await fetch(metaUrl, { next: { revalidate: 3600 } });

    if (!metaRes.ok) {
      return new NextResponse(null, { status: 404 });
    }

    const meta = (await metaRes.json()) as { thumbnailLink?: string };
    if (!meta.thumbnailLink) {
      return new NextResponse(null, { status: 404 });
    }

    // Aumentar resolução da capa gerada pelo Drive (=s220 -> =s480)
    const highResThumb = meta.thumbnailLink.replace(/=s\d+$/, "=s480");
    const imgRes = await fetch(highResThumb, { next: { revalidate: 86400 } });

    if (!imgRes.ok || !imgRes.body) {
      return new NextResponse(null, { status: 404 });
    }

    return new NextResponse(imgRes.body, {
      status: 200,
      headers: {
        "Content-Type": imgRes.headers.get("content-type") || "image/jpeg",
        "Cache-Control": "public, max-age=86400",
      },
    });
  } catch {
    return new NextResponse(null, { status: 500 });
  }
}
