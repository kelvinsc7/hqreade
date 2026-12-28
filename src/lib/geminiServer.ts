import { NextRequest } from "next/server";

export const GEMINI_FALLBACK_MODELS: { id: string; timeoutMs: number }[] = [
  { id: "gemini-flash-lite-latest", timeoutMs: 8500 },
  { id: "gemini-3.5-flash-lite", timeoutMs: 8500 },
  { id: "gemini-3.1-flash-lite", timeoutMs: 8500 },
  { id: "gemini-3.5-flash", timeoutMs: 15000 },
];

export function resolveGeminiKey(request: NextRequest): string | null {
  const headerKey = request.headers.get("x-gemini-api-key")?.trim();
  if (headerKey) return headerKey;
  const envKey = process.env.GEMINI_API_KEY?.trim();
  return envKey || null;
}

export interface GeminiCallResult {
  ok: boolean;
  status: number;
  text: string;
  model?: string;
  error?: string;
}

export async function callGeminiWithFallback(options: {
  apiKey: string;
  parts: Array<
    | { text: string }
    | { inlineData: { mimeType: string; data: string } }
  >;
  responseMimeType?: "application/json" | "text/plain";
  responseSchema?: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
}): Promise<GeminiCallResult> {
  const generationConfig: Record<string, unknown> = {
    temperature: options.temperature ?? 0.3,
  };
  if (options.responseMimeType) {
    generationConfig.responseMimeType = options.responseMimeType;
  }
  if (options.responseSchema) {
    generationConfig.responseSchema = options.responseSchema;
  }
  if (options.maxOutputTokens) {
    generationConfig.maxOutputTokens = options.maxOutputTokens;
  }

  const requestPayload = JSON.stringify({
    contents: [{ role: "user", parts: options.parts }],
    generationConfig,
  });

  let lastStatus = 503;
  let lastError = "Modelos Gemini temporariamente indisponíveis.";

  for (const model of GEMINI_FALLBACK_MODELS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), model.timeoutMs);

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model.id}:generateContent?key=${encodeURIComponent(options.apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: requestPayload,
      });

      clearTimeout(timer);

      if (!res.ok) {
        lastStatus = res.status;
        const errText = await res.text().catch(() => "");
        console.warn(`Gemini ${model.id} HTTP ${res.status}:`, errText.slice(0, 180));

        if (res.status === 400 || res.status === 401 || res.status === 403) {
          return {
            ok: false,
            status: res.status,
            text: "",
            error: `Erro de autenticação na API Gemini (${res.status}). Verifique sua chave.`,
          };
        }
        lastError = `Gemini ${model.id} retornou ${res.status}.`;
        continue;
      }

      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };

      const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
      if (!text.trim()) {
        lastError = `Gemini ${model.id} retornou resposta vazia.`;
        continue;
      }

      return {
        ok: true,
        status: 200,
        text,
        model: model.id,
      };
    } catch (err) {
      clearTimeout(timer);
      const isTimeout = err instanceof Error && err.name === "AbortError";
      lastStatus = isTimeout ? 504 : 503;
      lastError = isTimeout
        ? `Timeout em ${model.id}`
        : "Falha temporária na API Gemini.";
    }
  }

  return {
    ok: false,
    status: lastStatus,
    text: "",
    error: lastError,
  };
}
