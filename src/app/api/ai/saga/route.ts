import { NextRequest, NextResponse } from "next/server";
import { callGeminiWithFallback, resolveGeminiKey } from "@/lib/geminiServer";
import type { SagaIssue } from "@/app/api/sagas/route";

export interface AiGeneratedSaga {
  id: string;
  title: string;
  description: string;
  year: string;
  acts: string[];
  issues: SagaIssue[];
  createdAt: number;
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
      query?: string;
      existingTitles?: string[];
    };

    const query = (body.query || "").trim();
    const existing = (body.existingTitles || []).join(", ");

    const prompt = [
      "Você é um historiador e arquivista especialista em cronologia da Marvel Comics, respondendo em Português do Brasil (PT-BR).",
      query
        ? `O leitor quer montar a ordem completa de leitura da saga/evento: "${query}".`
        : `Sugira uma saga icônica da Marvel diferente destas já cadastradas (${existing || "Guerras Secretas (2015)"}) e monte sua ordem de leitura completa.`,
      "REGRAS IMPORTANTES:",
      "1. Organize a saga em 3 a 5 Atos claros (ex: 'Prólogo', 'Ato 1: O Início', 'Ato 2: Escalada', 'Ato 3: Clímax', 'Epílogo').",
      "2. Liste entre 14 e 32 edições em ordem cronológica EXATA de leitura, incluindo a minissérie principal e os tie-ins essenciais (marque `type` como 'Principal' para a história central e 'Opcional' para complementares/tie-ins).",
      "3. Use os nomes das séries em Português do Brasil como normalmente são publicados no Brasil (ex: 'Guerra Civil', 'Novos Vingadores', 'O Espetacular Homem-Aranha', 'Capitão América', 'Homem de Ferro', 'Vingadores', 'X-Men', 'Quarteto Fantástico', 'Demolidor', 'Thor', 'Wolverine', 'Hulk', 'Dinastia M', 'Invasão Secreta', 'Infinito', 'Aniquilação').",
      "4. Em `issue`, informe o número limpo da edição (ex: '01', '02', '532', '21').",
      "5. Em `arc`, coloque o subtítulo ou arco curto, e em `notes` uma dica curta de contexto sem spoilers.",
    ].join("\n");

    const result = await callGeminiWithFallback({
      apiKey,
      parts: [{ text: prompt }],
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" },
          description: { type: "STRING" },
          year: { type: "STRING" },
          acts: { type: "ARRAY", items: { type: "STRING" } },
          issues: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                act: { type: "STRING" },
                series: { type: "STRING" },
                issue: { type: "STRING" },
                arc: { type: "STRING" },
                notes: { type: "STRING" },
                type: { type: "STRING", enum: ["Principal", "Opcional"] },
              },
              required: ["act", "series", "issue", "arc", "notes", "type"],
            },
          },
        },
        required: ["title", "description", "year", "acts", "issues"],
      },
      temperature: 0.3,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error || "Erro ao gerar saga com IA." },
        { status: result.status }
      );
    }

    const parsed = JSON.parse(result.text) as {
      title?: string;
      description?: string;
      year?: string;
      acts?: string[];
      issues?: {
        act: string;
        series: string;
        issue: string;
        arc: string;
        notes: string;
        type: "Principal" | "Opcional";
      }[];
    };

    const issues: SagaIssue[] = (parsed.issues || []).map((item, idx) => ({
      order: idx + 1,
      act: item.act || "Ato 1",
      series: (item.series || "").trim(),
      issue: String(item.issue || "").trim(),
      arc: item.arc || "",
      status: "Não Lido",
      rating: undefined,
      notes: item.notes || "",
      type: item.type === "Opcional" ? "Opcional" : "Principal",
    }));

    const acts =
      Array.isArray(parsed.acts) && parsed.acts.length > 0
        ? parsed.acts
        : Array.from(new Set(issues.map((i) => i.act)));

    const saga: AiGeneratedSaga = {
      id: `ai-saga-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: (parsed.title || query || "Nova Saga Marvel").trim(),
      description: (parsed.description || "").trim(),
      year: (parsed.year || "").trim(),
      acts,
      issues,
      createdAt: Date.now(),
    };

    return NextResponse.json({ saga, model: result.model });
  } catch (err) {
    console.error("Erro em /api/ai/saga:", err);
    return NextResponse.json(
      { error: "Erro ao gerar ordem de leitura da saga." },
      { status: 500 }
    );
  }
}
