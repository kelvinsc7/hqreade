import { NextRequest, NextResponse } from "next/server";
import { callGeminiWithFallback, resolveGeminiKey } from "@/lib/geminiServer";

export interface AiComicSummaryResponse {
  synopsis: string;
  highlights: string[];
  characters: string[];
  hook: string;
  recommendations: {
    series: string;
    issue: string;
    reason: string;
  }[];
  model?: string;
}

export async function POST(request: NextRequest) {
  const apiKey = resolveGeminiKey(request);
  if (!apiKey) {
    return NextResponse.json(
      { code: "MISSING_GEMINI_KEY", error: "GEMINI_API_KEY não configurada." },
      { status: 400 }
    );
  }

  try {
    const body = (await request.json()) as {
      mode?: "comic-summary" | "recommendations";
      comicTitle?: string;
      pageExcerpts?: string[];
      readTitles?: string[];
      topRated?: { title: string; score: number }[];
    };

    if (body.mode === "recommendations") {
      const readList = (body.readTitles || []).slice(0, 25);
      const topList = (body.topRated || []).slice(0, 12);

      const prompt = [
        "Você é um curador especialista em HQs da Marvel respondendo em Português do Brasil (PT-BR).",
        "Com base no histórico de leitura e nas notas do leitor, sugira 5 próximas leituras incríveis da Marvel (dando preferência a títulos famosos em português como 'Vingadores', 'Novos Vingadores', 'O Espetacular Homem-Aranha', 'Demolidor', 'X-Men', 'Thor', 'Capitão América', 'Guerras Secretas', 'Guerra Civil', 'Infinito', 'Hulk', 'Wolverine', 'Quarteto Fantástico', 'Justiceiro').",
        readList.length > 0
          ? `HQs lidas recentemente: ${readList.join("; ")}`
          : "O leitor está começando o histórico agora.",
        topList.length > 0
          ? `HQs mais bem avaliadas pelo leitor: ${topList.map((r) => `${r.title} (nota ${r.score}/10)`).join("; ")}`
          : "",
        "Para cada sugestão, informe: `series` (nome da série em PT-BR), `issue` (número da edição inicial, ex: '01' ou '001'), `reason` (por que ele vai gostar em 1 frase curta) e `era` (ex: 'Era Moderna', 'Anos 2000', 'Era de Prata').",
      ]
        .filter(Boolean)
        .join("\n");

      const result = await callGeminiWithFallback({
        apiKey,
        parts: [{ text: prompt }],
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            recommendations: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  series: { type: "STRING" },
                  issue: { type: "STRING" },
                  reason: { type: "STRING" },
                  era: { type: "STRING" },
                },
                required: ["series", "issue", "reason", "era"],
              },
            },
          },
          required: ["recommendations"],
        },
        temperature: 0.5,
      });

      if (!result.ok) {
        return NextResponse.json(
          { error: result.error || "Erro ao gerar recomendações." },
          { status: result.status }
        );
      }

      const parsed = JSON.parse(result.text);
      return NextResponse.json({
        recommendations: Array.isArray(parsed.recommendations)
          ? parsed.recommendations
          : [],
        model: result.model,
      });
    }

    // Modo padrão: Resumo completo da HQ recém-finalizada + 3 sugestões de continuação
    const comicTitle = (body.comicTitle || "").trim();
    if (!comicTitle) {
      return NextResponse.json(
        { error: "Título da HQ ausente." },
        { status: 400 }
      );
    }

    const excerpts = (body.pageExcerpts || []).slice(0, 18).join("\n");
    const prompt = [
      "Você é um especialista em quadrinhos da Marvel criando um resumo de diário de leitura em Português do Brasil (PT-BR).",
      `HQ finalizada pelo leitor: "${comicTitle}".`,
      excerpts
        ? `Trechos reais de diálogos lidos nesta HQ (use como base principal):\n${excerpts.slice(0, 4500)}`
        : "Não há trechos de diálogo anexados; use seu conhecimento sobre esta edição da Marvel.",
      "Gere um JSON estruturado com:",
      "1. `synopsis`: Resumo conciso em 2-3 frases do que aconteceu nesta edição (SEM spoilers de edições futuras).",
      "2. `highlights`: Lista de 3 a 4 acontecimentos-chave em tópicos curtos.",
      "3. `characters`: Lista dos 3 a 6 personagens principais que aparecem.",
      "4. `hook`: 1 frase curta sobre o gancho/consequência para as próximas edições.",
      "5. `recommendations`: 3 sugestões de próximas leituras relacionadas (com `series` em PT-BR, `issue` como número ex: '01', e `reason` curto).",
    ].join("\n");

    const result = await callGeminiWithFallback({
      apiKey,
      parts: [{ text: prompt }],
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          synopsis: { type: "STRING" },
          highlights: { type: "ARRAY", items: { type: "STRING" } },
          characters: { type: "ARRAY", items: { type: "STRING" } },
          hook: { type: "STRING" },
          recommendations: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                series: { type: "STRING" },
                issue: { type: "STRING" },
                reason: { type: "STRING" },
              },
              required: ["series", "issue", "reason"],
            },
          },
        },
        required: [
          "synopsis",
          "highlights",
          "characters",
          "hook",
          "recommendations",
        ],
      },
      temperature: 0.35,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error || "Erro ao gerar resumo da HQ." },
        { status: result.status }
      );
    }

    const parsed = JSON.parse(result.text) as AiComicSummaryResponse;
    return NextResponse.json({
      synopsis: parsed.synopsis || "",
      highlights: Array.isArray(parsed.highlights) ? parsed.highlights : [],
      characters: Array.isArray(parsed.characters) ? parsed.characters : [],
      hook: parsed.hook || "",
      recommendations: Array.isArray(parsed.recommendations)
        ? parsed.recommendations
        : [],
      model: result.model,
    });
  } catch (err) {
    console.error("Erro em /api/ai/summary:", err);
    return NextResponse.json(
      { error: "Erro ao processar resumo com IA." },
      { status: 500 }
    );
  }
}
