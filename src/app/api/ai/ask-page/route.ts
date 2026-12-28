import { NextRequest, NextResponse } from "next/server";
import { callGeminiWithFallback, resolveGeminiKey } from "@/lib/geminiServer";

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
      imageBase64?: string;
      mimeType?: string;
      comicTitle?: string;
      pageNumber?: number;
      question?: string;
    };

    if (!body.imageBase64 || body.imageBase64.length < 100) {
      return NextResponse.json(
        { error: "Imagem da página ausente ou inválida." },
        { status: 400 }
      );
    }

    const question =
      (body.question || "").trim() ||
      "Quem são os personagens nesta página e qual o contexto desta cena?";

    const prompt = [
      "Você é um especialista enciclopédico em quadrinhos da Marvel (Universo 616, Ultimate e afins), respondendo em Português do Brasil (PT-BR).",
      `HQ atual: "${body.comicTitle || "Desconhecida"}" (Página ${body.pageNumber || "?"}).`,
      `Pergunta do leitor: "${question}"`,
      "REGRAS IMPORTANTES:",
      "1. Responda de forma clara, direta e envolvente (máximo 3 parágrafos curtos ou tópicos objetivos).",
      "2. PROIBIDO DAR SPOILERS de edições futuras ou do final desta edição/saga! Comente apenas o que já é conhecido até este ponto da história e o que aparece nesta página.",
      "3. Se identificar personagens, diga o nome em português (e original em inglês entre parênteses se ajudar), afiliação/equipe e papel rápido na cena.",
      "4. Se houver referências a eventos anteriores, cite o nome da saga para o leitor se situar.",
    ].join("\n");

    const result = await callGeminiWithFallback({
      apiKey,
      parts: [
        { text: prompt },
        {
          inlineData: {
            mimeType: body.mimeType || "image/jpeg",
            data: body.imageBase64,
          },
        },
      ],
      temperature: 0.35,
      maxOutputTokens: 700,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error || "Erro ao consultar IA." },
        { status: result.status }
      );
    }

    return NextResponse.json({
      answer: result.text.trim(),
      model: result.model,
    });
  } catch (err) {
    console.error("Erro em /api/ai/ask-page:", err);
    return NextResponse.json(
      { error: "Erro ao processar pergunta sobre a página." },
      { status: 500 }
    );
  }
}
