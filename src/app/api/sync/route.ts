import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";

function getRedisConfig(): { url: string; token: string } | null {
  const url = (
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL ||
    ""
  ).trim();
  const token = (
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    ""
  ).trim();

  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ""), token };
}

function buildSyncKey(code: string): string {
  const normalized = code.trim().toLowerCase();
  const hash = crypto
    .createHash("sha256")
    .update(`hqread-sync-v1:${normalized}`)
    .digest("hex")
    .slice(0, 32);
  return `hqread:sync:${hash}`;
}

export async function GET(request: NextRequest) {
  const cfg = getRedisConfig();
  if (!cfg) {
    return NextResponse.json(
      {
        code: "SYNC_NOT_CONFIGURED",
        error: "Banco Upstash Redis não configurado no servidor.",
      },
      { status: 503 }
    );
  }

  const syncCode = request.nextUrl.searchParams.get("code")?.trim() || "";
  if (syncCode.length < 3) {
    return NextResponse.json(
      { error: "Informe um código de sincronização com pelo menos 3 caracteres." },
      { status: 400 }
    );
  }

  try {
    const key = buildSyncKey(syncCode);
    const res = await fetch(`${cfg.url}/get/${encodeURIComponent(key)}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
      },
      cache: "no-store",
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error("Upstash GET error:", res.status, errText.slice(0, 200));
      return NextResponse.json(
        { error: "Erro ao ler sincronização na nuvem." },
        { status: 502 }
      );
    }

    const json = (await res.json()) as { result: string | null };
    if (!json.result) {
      return NextResponse.json({
        exists: false,
        updatedAt: 0,
        data: null,
      });
    }

    const parsed = JSON.parse(json.result) as {
      updatedAt?: number;
      data?: Record<string, string | null>;
    };

    return NextResponse.json({
      exists: true,
      updatedAt: Number(parsed.updatedAt || 0),
      data: parsed.data || {},
    });
  } catch (err) {
    console.error("Erro em GET /api/sync:", err);
    return NextResponse.json(
      { error: "Falha ao consultar sincronização na nuvem." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const cfg = getRedisConfig();
  if (!cfg) {
    return NextResponse.json(
      {
        code: "SYNC_NOT_CONFIGURED",
        error: "Banco Upstash Redis não configurado no servidor.",
      },
      { status: 503 }
    );
  }

  try {
    const body = (await request.json()) as {
      code?: string;
      updatedAt?: number;
      data?: Record<string, string | null>;
    };

    const syncCode = (body.code || "").trim();
    if (syncCode.length < 3) {
      return NextResponse.json(
        { error: "Código de sincronização inválido (mínimo 3 caracteres)." },
        { status: 400 }
      );
    }

    if (!body.data || typeof body.data !== "object") {
      return NextResponse.json(
        { error: "Payload de sincronização inválido." },
        { status: 400 }
      );
    }

    // Filtrar apenas chaves legítimas do HqRead (nunca salvar chaves de API privadas!)
    const safeData: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(body.data)) {
      if (
        k.startsWith("hqread_") &&
        !k.includes("api_key") &&
        (typeof v === "string" || v === null)
      ) {
        safeData[k] = v;
      }
    }

    const updatedAt = Number(body.updatedAt) || Date.now();
    const key = buildSyncKey(syncCode);
    const serialized = JSON.stringify({ updatedAt, data: safeData });

    // Upstash REST pipeline / POST command: ["SET", key, serialized]
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(["SET", key, serialized]),
      cache: "no-store",
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error("Upstash SET error:", res.status, errText.slice(0, 200));
      return NextResponse.json(
        { error: "Erro ao salvar sincronização na nuvem." },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      updatedAt,
      keysSaved: Object.keys(safeData).length,
    });
  } catch (err) {
    console.error("Erro em POST /api/sync:", err);
    return NextResponse.json(
      { error: "Falha ao enviar sincronização para a nuvem." },
      { status: 500 }
    );
  }
}
