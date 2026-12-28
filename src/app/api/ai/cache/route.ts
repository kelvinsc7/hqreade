import { NextRequest, NextResponse } from "next/server";
import {
  getAllCachedAiPagesFromRedis,
  saveCachedAiPageToRedis,
} from "@/lib/aiRedisCache";

/**
 * GET /api/ai/cache?comicId=...&lang=pt
 * Retorna de uma só vez TODAS as páginas já analisadas pela IA para esta HQ!
 */
export async function GET(request: NextRequest) {
  const comicId = request.nextUrl.searchParams.get("comicId")?.trim() || "";
  const lang = request.nextUrl.searchParams.get("lang")?.trim() || "pt";
  const result = await getAllCachedAiPagesFromRedis(comicId, lang);
  return NextResponse.json(result);
}

/**
 * POST /api/ai/cache
 * Atualiza manualmente o cache de uma página (ex: quando o usuário reordena balões/quadros)
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      comicId?: string;
      lang?: string;
      pageNumber?: number;
      data?: { bubbles: unknown[]; panels: unknown[] };
    };

    if (!body.comicId || !body.pageNumber || !body.data) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    const saved = await saveCachedAiPageToRedis(
      body.comicId,
      body.lang || "pt",
      body.pageNumber,
      body.data
    );
    return NextResponse.json({ ok: saved });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
