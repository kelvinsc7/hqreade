import { NextRequest, NextResponse } from "next/server";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3/files";

const FALLBACK_COVER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 360">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#27272a"/>
      <stop offset="100%" stop-color="#09090b"/>
    </linearGradient>
  </defs>
  <rect width="240" height="360" fill="url(#bg)"/>
  <rect x="14" y="14" width="212" height="332" rx="12" fill="none" stroke="#3f3f46" stroke-width="2"/>
  <rect x="76" y="130" width="88" height="88" rx="20" fill="#dc2626" fill-opacity="0.18"/>
  <path d="M98 156c0-4 3-7 7-7h10c7 0 13 6 13 13v34c-3-3-7-5-12-5h-11c-4 0-7-3-7-7v-28zm44 0c0-4-3-7-7-7h-10c-7 0-13 6-13 13v34c3-3 7-5 12-5h11c4 0 7-3 7-7v-28z" fill="#ef4444"/>
  <text x="120" y="252" text-anchor="middle" fill="#a1a1aa" font-family="system-ui,sans-serif" font-size="13" font-weight="700" letter-spacing="2">HQREAD</text>
</svg>`;

function fallbackSvgResponse() {
  return new NextResponse(FALLBACK_COVER_SVG, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}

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
    return fallbackSvgResponse();
  }

  try {
    const metaUrl = `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?fields=thumbnailLink&supportsAllDrives=true&key=${encodeURIComponent(apiKey)}`;
    const metaRes = await fetch(metaUrl, { next: { revalidate: 3600 } });

    if (!metaRes.ok) {
      return fallbackSvgResponse();
    }

    const meta = (await metaRes.json()) as { thumbnailLink?: string };
    if (!meta.thumbnailLink) {
      return fallbackSvgResponse();
    }

    const highResThumb = meta.thumbnailLink.replace(/=s\d+$/, "=s480");
    const imgRes = await fetch(highResThumb, { next: { revalidate: 86400 } });

    if (!imgRes.ok || !imgRes.body) {
      return fallbackSvgResponse();
    }

    return new NextResponse(imgRes.body, {
      status: 200,
      headers: {
        "Content-Type": imgRes.headers.get("content-type") || "image/jpeg",
        "Cache-Control": "public, max-age=86400",
      },
    });
  } catch {
    return fallbackSvgResponse();
  }
}
