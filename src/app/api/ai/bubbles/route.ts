import { NextRequest, NextResponse } from "next/server";
import {
  getCachedAiPageFromRedis,
  saveCachedAiPageToRedis,
} from "@/lib/aiRedisCache";

const GEMINI_MODELS: { id: string; timeoutMs: number }[] = [
  { id: "gemini-flash-lite-latest", timeoutMs: 7000 },
  { id: "gemini-3.5-flash-lite", timeoutMs: 7000 },
  { id: "gemini-3.1-flash-lite", timeoutMs: 7000 },
  { id: "gemini-3.5-flash", timeoutMs: 12000 },
];

export type AiBubbleKind = "speech" | "thought" | "narration" | "shout";
export type AiBubbleShape =
  | "oval"
  | "rounded_rect"
  | "cloud"
  | "burst"
  | "caption";

export interface AiBubbleResult {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  kind: AiBubbleKind;
  shape: AiBubbleShape;
  bgColor?: string;
  textColor?: string;
  borderColor?: string;
  tailPoint?: { x: number; y: number };
  index: number;
}

export interface AiPanelResult {
  x: number;
  y: number;
  w: number;
  h: number;
  index: number;
}

function resolveGeminiKey(request: NextRequest): string | null {
  const headerKey = request.headers.get("x-gemini-api-key")?.trim();
  if (headerKey) return headerKey;
  const envKey = process.env.GEMINI_API_KEY?.trim();
  return envKey || null;
}

export async function POST(request: NextRequest) {
  const apiKey = resolveGeminiKey(request);

  if (!apiKey) {
    return NextResponse.json(
      {
        code: "MISSING_GEMINI_KEY",
        error: "GEMINI_API_KEY não configurada.",
      },
      { status: 400 }
    );
  }

  try {
    const body = (await request.json()) as {
      imageBase64?: string;
      mimeType?: string;
      translateToPt?: boolean;
      comicId?: string;
      pageNumber?: number;
    };

    const translateToPt = Boolean(body.translateToPt);
    const lang = translateToPt ? "pt" : "orig";

    // Cache compartilhado na nuvem (Upstash Redis): se esta página já foi analisada em qualquer aparelho, retorna na hora sem gastar Gemini!
    if (body.comicId && body.pageNumber && body.pageNumber > 1) {
      const cloudHit = await getCachedAiPageFromRedis(
        body.comicId,
        lang,
        body.pageNumber
      );
      if (cloudHit && Array.isArray(cloudHit.bubbles)) {
        return NextResponse.json({
          panels: Array.isArray(cloudHit.panels) ? cloudHit.panels : [],
          bubbles: cloudHit.bubbles,
          model: "redis-cache",
          source: "ai",
          cached: true,
        });
      }
    }

    if (!body.imageBase64 || body.imageBase64.length < 100) {
      return NextResponse.json(
        { error: "Imagem da página ausente ou inválida." },
        { status: 400 }
      );
    }

    const mimeType = body.mimeType || "image/jpeg";

    const prompt = [
      "You are an expert comic book lettering and panel-layout analyzer.",
      "Analyze this comic book page and return BOTH:",
      "A) `panels`: EVERY distinct comic book panel (quadro) on this page, ordered STRICTLY in Western comic reading order (top-to-bottom, left-to-right, respecting multi-row and nested/inset layouts). Each panel has box_2d = [ymin, xmin, ymax, xmax] with integers 0-1000. If it is a single full-page splash or cover, return 1 panel covering the artwork.",
      "B) `bubbles`: EVERY real speech bubble, thought bubble, and narration/caption box on this page.",
      "STRICT RULES FOR BUBBLES:",
      "1. IGNORE sound effects / onomatopoeia (e.g. BANG, FWOOSH, GRRRR, CHOMPF), big comic titles/logos, credit bars at the bottom, clouds, teeth, smoke, or background artwork.",
      "2. Order `bubbles` STRICTLY in Western comic reading order: panel by panel (matching the order of `panels`), and within each panel top-to-bottom, left-to-right.",
      "3. For each bubble, return its tight bounding box as box_2d = [ymin, xmin, ymax, xmax] with integers from 0 to 1000.",
      translateToPt
        ? "4. OBRIGATÓRIO: Retorne TODO o campo `text` ESTRITAMENTE em Português do Brasil (PT-BR). Se o balão original JÁ estiver em português, mantenha exatamente em português — NUNCA traduza para inglês! Se estiver em inglês ou outro idioma, traduza para português do Brasil natural e fluente. Reconstrua letras borradas pelo contexto."
        : "4. Transcribe the exact text inside each bubble cleanly in its original language (often Portuguese or English). NEVER translate to another language. When a scan is blurry or pixelated, carefully reconstruct the real words from context so the sentence makes natural sense.",
      "5. Classify `kind` ('speech', 'thought', 'narration', 'shout') AND `shape` to FAITHFULLY match the drawn contour of the original bubble: 'oval' (classic smooth speech balloon — use 'oval' for normal speech!), 'rounded_rect' (rectangular with rounded corners), 'cloud' (ONLY if it literally has puffy scalloped cloud edges AND round thought dots ○ ○ •), 'burst' (jagged/spiky shout or explosion), or 'caption' (sharp rectangular narration box).",
      "6. Detect the original bubble colors as hex codes: `bg_color` (fill color, e.g. '#ffffff' white, '#fef08a' yellow narration, '#18181b' black caption, '#fbcfe8' pink, '#dbeafe' light blue), `text_color` ('#09090b' dark or '#ffffff' white), and `border_color` (e.g. '#09090b' black or '#dc2626' red).",
      "7. SPEAKER TAIL DETECTION (CRITICAL): Look closely at the drawn tail/pointer coming out of this bubble. A tail ALWAYS points to a character INSIDE THE SAME PANEL (never across a panel border into another panel!). If there is a visible tail pointing to a speaker in the same panel, set `has_tail: true` and `tail_point: [y, x]` (integers 0-1000, Y FIRST then X) to the EXACT TIP of the drawn tail right next to the speaker's mouth/head (OUTSIDE `box_2d`, within the same panel). If it is a narration box (`caption`) or off-panel voice with NO visible tail, set `has_tail: false` and `tail_point: []`.",
      "8. If there are NO speech bubbles or narration boxes on this page (e.g. cover or silent splash page), return an empty `bubbles` array.",
    ].join("\n");

    const requestPayload = JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType,
                data: body.imageBase64,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            panels: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  box_2d: {
                    type: "ARRAY",
                    items: { type: "INTEGER" },
                    description: "[ymin, xmin, ymax, xmax] normalized 0-1000",
                  },
                },
                required: ["box_2d"],
              },
            },
            bubbles: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  box_2d: {
                    type: "ARRAY",
                    items: { type: "INTEGER" },
                    description: "[ymin, xmin, ymax, xmax] normalized 0-1000",
                  },
                  text: { type: "STRING" },
                  kind: {
                    type: "STRING",
                    enum: ["speech", "thought", "narration", "shout"],
                  },
                  shape: {
                    type: "STRING",
                    enum: ["oval", "rounded_rect", "cloud", "burst", "caption"],
                  },
                  bg_color: {
                    type: "STRING",
                    description: "Hex fill color of the original bubble/caption, e.g. #ffffff or #fef08a",
                  },
                  text_color: {
                    type: "STRING",
                    description: "Hex text color, e.g. #09090b or #ffffff",
                  },
                  border_color: {
                    type: "STRING",
                    description: "Hex border color, e.g. #09090b",
                  },
                  has_tail: {
                    type: "BOOLEAN",
                    description: "true ONLY if this bubble has a visible tail/pointer aiming at a speaker",
                  },
                  tail_point: {
                    type: "ARRAY",
                    items: { type: "INTEGER" },
                    description:
                      "[y, x] normalized 0-1000 (Y first, X second) at the tip of the tail / speaker's mouth OUTSIDE box_2d, or [] if has_tail is false",
                  },
                },
                required: [
                  "box_2d",
                  "text",
                  "kind",
                  "shape",
                  "bg_color",
                  "text_color",
                  "has_tail",
                  "tail_point",
                ],
              },
            },
          },
          required: ["panels", "bubbles"],
        },
      },
    });

    let lastStatus = 503;
    let lastErrorMessage = "Modelos Gemini temporariamente indisponíveis.";

    for (const model of GEMINI_MODELS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), model.timeoutMs);

      try {
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model.id}:generateContent?key=${encodeURIComponent(apiKey)}`;

        const geminiRes = await fetch(geminiUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: requestPayload,
        });

        clearTimeout(timer);

        if (!geminiRes.ok) {
          lastStatus = geminiRes.status;
          const errText = await geminiRes.text().catch(() => "");
          console.warn(
            `Gemini ${model.id} HTTP ${geminiRes.status}:`,
            errText.slice(0, 180)
          );

          // Chave inválida ou requisição malformada — não adianta tentar outro modelo
          if (
            geminiRes.status === 400 ||
            geminiRes.status === 401 ||
            geminiRes.status === 403
          ) {
            return NextResponse.json(
              {
                code: "GEMINI_AUTH_ERROR",
                error: `Erro na API Gemini (${geminiRes.status}). Verifique sua chave.`,
              },
              { status: geminiRes.status }
            );
          }

          lastErrorMessage = `Gemini ${model.id} retornou ${geminiRes.status}.`;
          continue;
        }

        const data = (await geminiRes.json()) as {
          candidates?: {
            content?: { parts?: { text?: string }[] };
          }[];
        };

        const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
        const parsed = JSON.parse(rawText) as {
          panels?: {
            box_2d?: number[];
          }[];
          bubbles?: {
            box_2d?: number[];
            text?: string;
            kind?: AiBubbleKind;
            shape?: AiBubbleShape;
            bg_color?: string;
            text_color?: string;
            border_color?: string;
            has_tail?: boolean;
            tail_point?: number[];
          }[];
        };

        const panels: AiPanelResult[] = [];
        for (const item of parsed.panels || []) {
          const box = item.box_2d;
          if (!Array.isArray(box) || box.length !== 4) continue;

          const ymin = Math.max(0, Math.min(1000, Number(box[0]))) / 1000;
          const xmin = Math.max(0, Math.min(1000, Number(box[1]))) / 1000;
          const ymax = Math.max(0, Math.min(1000, Number(box[2]))) / 1000;
          const xmax = Math.max(0, Math.min(1000, Number(box[3]))) / 1000;

          const w = xmax - xmin;
          const h = ymax - ymin;
          if (w < 0.08 || h < 0.06) continue;

          panels.push({
            x: xmin,
            y: ymin,
            w,
            h,
            index: panels.length,
          });
        }

        const bubbles: AiBubbleResult[] = [];
        for (const item of parsed.bubbles || []) {
          const box = item.box_2d;
          const text = (item.text || "").trim();
          if (!Array.isArray(box) || box.length !== 4 || !text) continue;

          const ymin = Math.max(0, Math.min(1000, Number(box[0]))) / 1000;
          const xmin = Math.max(0, Math.min(1000, Number(box[1]))) / 1000;
          const ymax = Math.max(0, Math.min(1000, Number(box[2]))) / 1000;
          const xmax = Math.max(0, Math.min(1000, Number(box[3]))) / 1000;

          const w = Math.max(0.04, xmax - xmin);
          const h = Math.max(0.025, ymax - ymin);
          if (w <= 0 || h <= 0 || w > 0.92 || h > 0.7) continue;

          let tailPoint: { x: number; y: number } | undefined;
          const isCaption =
            item.kind === "narration" || item.shape === "caption";
          if (
            item.has_tail !== false &&
            !isCaption &&
            Array.isArray(item.tail_point) &&
            item.tail_point.length === 2
          ) {
            const ty =
              Math.max(0, Math.min(1000, Number(item.tail_point[0]))) / 1000;
            const tx =
              Math.max(0, Math.min(1000, Number(item.tail_point[1]))) / 1000;
            if (Number.isFinite(tx) && Number.isFinite(ty)) {
              // Validar distância razoável da borda do balão (evita ponta atravessando para outro quadro!)
              const nearX = Math.max(xmin, Math.min(xmax, tx));
              const nearY = Math.max(ymin, Math.min(ymax, ty));
              const edgeDist = Math.hypot(tx - nearX, ty - nearY);
              if (edgeDist > 0.008 && edgeDist < 0.24) {
                tailPoint = { x: tx, y: ty };
              }
            }
          }

          const kind: AiBubbleKind = item.kind || "speech";
          const shape: AiBubbleShape =
            item.shape ||
            (kind === "narration"
              ? "caption"
              : kind === "thought"
                ? "cloud"
                : kind === "shout"
                  ? "burst"
                  : "oval");

          const validHex = (val?: string): string | undefined => {
            if (!val) return undefined;
            const cleaned = val.trim();
            return /^#[0-9a-fA-F]{3,8}$/.test(cleaned) ? cleaned : undefined;
          };

          bubbles.push({
            x: xmin,
            y: ymin,
            w,
            h,
            text,
            kind,
            shape,
            bgColor: validHex(item.bg_color),
            textColor: validHex(item.text_color),
            borderColor: validHex(item.border_color),
            tailPoint,
            index: bubbles.length,
          });
        }

        // Ordenar balões RIGOROSAMENTE quadro por quadro (evita pular do quadro da esquerda para a direita no meio!)
        if (panels.length > 1 && bubbles.length > 1) {
          const getPanelIdx = (b: AiBubbleResult): number => {
            const cx = b.x + b.w / 2;
            const cy = b.y + b.h / 2;
            const inside = panels.findIndex(
              (p) =>
                cx >= p.x - 0.02 &&
                cx <= p.x + p.w + 0.02 &&
                cy >= p.y - 0.02 &&
                cy <= p.y + p.h + 0.02
            );
            if (inside >= 0) return inside;
            let bestIdx = 0;
            let bestDist = Infinity;
            for (let i = 0; i < panels.length; i++) {
              const p = panels[i];
              const d = Math.hypot(p.x + p.w / 2 - cx, p.y + p.h / 2 - cy);
              if (d < bestDist) {
                bestDist = d;
                bestIdx = i;
              }
            }
            return bestIdx;
          };

          bubbles.sort((a, b) => {
            const pa = getPanelIdx(a);
            const pb = getPanelIdx(b);
            if (pa !== pb) return pa - pb;
            // Dentro do mesmo quadro: de cima para baixo; se na mesma faixa vertical, esquerda para direita
            if (Math.abs(a.y - b.y) > 0.045) return a.y - b.y;
            return a.x - b.x;
          });
          bubbles.forEach((b, idx) => {
            b.index = idx;
          });
        }

        // Salvar permanentemente no cache Upstash Redis para nunca mais precisar analisar esta página de novo!
        if (body.comicId && body.pageNumber && body.pageNumber > 1) {
          await saveCachedAiPageToRedis(body.comicId, lang, body.pageNumber, {
            panels,
            bubbles,
          });
        }

        return NextResponse.json({
          panels,
          bubbles,
          model: model.id,
          source: "ai",
          cached: false,
        });
      } catch (attemptErr) {
        clearTimeout(timer);
        const isTimeout =
          attemptErr instanceof Error && attemptErr.name === "AbortError";
        console.warn(
          `Gemini ${model.id} ${isTimeout ? "timeout" : "falhou"}:`,
          attemptErr instanceof Error ? attemptErr.message : attemptErr
        );
        lastStatus = isTimeout ? 504 : 503;
        lastErrorMessage = isTimeout
          ? `Timeout em ${model.id}`
          : "Falha temporária na API Gemini.";
      }
    }

    return NextResponse.json(
      {
        code: "GEMINI_UNAVAILABLE",
        error: lastErrorMessage,
      },
      { status: lastStatus }
    );
  } catch (err) {
    console.error("Erro na rota /api/ai/bubbles:", err);
    return NextResponse.json(
      { error: "Erro ao processar detecção de balões com IA." },
      { status: 500 }
    );
  }
}
