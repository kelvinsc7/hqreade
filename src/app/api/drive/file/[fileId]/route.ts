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

async function proxyDriveFile(
  request: NextRequest,
  fileId: string,
  method: "GET" | "HEAD"
) {
  const apiKey = resolveApiKey(request);

  if (!apiKey) {
    return NextResponse.json(
      { error: "Google Drive API Key não configurada." },
      { status: 400 }
    );
  }

  const targetUrl = `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true&key=${encodeURIComponent(apiKey)}`;

  const upstreamHeaders = new Headers();
  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    upstreamHeaders.set("Range", rangeHeader);
  }

  try {
    const upstream = await fetch(targetUrl, {
      method,
      headers: upstreamHeaders,
      cache: "no-store",
    });

    if (!upstream.ok && upstream.status !== 206) {
      const errorText = await upstream.text().catch(() => "");
      return NextResponse.json(
        {
          error: "Não foi possível carregar o arquivo do Google Drive.",
          status: upstream.status,
          details: errorText.slice(0, 300),
        },
        { status: upstream.status }
      );
    }

    const responseHeaders = new Headers();
    responseHeaders.set(
      "Content-Type",
      upstream.headers.get("content-type") || "application/octet-stream"
    );
    responseHeaders.set("Accept-Ranges", "bytes");
    responseHeaders.set("Cache-Control", "private, max-age=3600");

    const contentRange = upstream.headers.get("content-range");
    if (contentRange) {
      responseHeaders.set("Content-Range", contentRange);
    }

    if (method === "HEAD") {
      const contentLength = upstream.headers.get("content-length");
      if (contentLength) {
        responseHeaders.set("Content-Length", contentLength);
        responseHeaders.set("X-File-Size", contentLength);
      }
      return new NextResponse(null, {
        status: upstream.status,
        headers: responseHeaders,
      });
    }

    // Para requisições Range (206), retornar o ArrayBuffer garante Content-Length exato
    // e evita que o servidor converta para Transfer-Encoding: chunked (quebrando pdf.js)
    if (upstream.status === 206 || rangeHeader) {
      const buffer = await upstream.arrayBuffer();
      responseHeaders.set("Content-Length", String(buffer.byteLength));
      return new NextResponse(buffer, {
        status: upstream.status,
        headers: responseHeaders,
      });
    }

    const contentLength = upstream.headers.get("content-length");
    if (contentLength) {
      responseHeaders.set("Content-Length", contentLength);
    }

    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (err) {
    console.error("Erro ao fazer proxy do arquivo:", err);
    return NextResponse.json(
      { error: "Falha ao transmitir o arquivo." },
      { status: 500 }
    );
  }
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ fileId: string }> }
) {
  const { fileId } = await context.params;
  return proxyDriveFile(request, fileId, "GET");
}

export async function HEAD(
  request: NextRequest,
  context: { params: Promise<{ fileId: string }> }
) {
  const { fileId } = await context.params;
  return proxyDriveFile(request, fileId, "HEAD");
}
