import { NextRequest, NextResponse } from "next/server";
import { callGeminiWithFallback, resolveGeminiKey } from "@/lib/geminiServer";

export interface ScannedCharacter {
  name: string;
  realName: string;
  originalName: string;
  alignment: "Herói" | "Vilão" | "Anti-herói" | "Aliado";
  teams: string[];
  powers: string[];
  firstAppearance: string;
  bio: string;
  roleInScene: string;
  alternatives?: string[];
  x: number;
  y: number;
  w: number;
  h: number;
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
      mode?: "scan" | "lookup";
      characterName?: string;
      imageBase64?: string;
      mimeType?: string;
      comicTitle?: string;
      pageNumber?: number;
    };

    // Modo Correção: buscar ficha técnica verdadeira de um personagem específico (por nome escolhido/digitado)
    if (body.mode === "lookup") {
      const targetName = (body.characterName || "").trim();
      if (!targetName) {
        return NextResponse.json(
          { error: "Informe o nome do personagem para buscar a ficha técnica." },
          { status: 400 }
        );
      }

      const lookupPrompt = [
        "Você é um especialista enciclopédico em quadrinhos da Marvel Comics, respondendo em Português do Brasil (PT-BR).",
        `O leitor corrigiu a identificação de um personagem na HQ "${body.comicTitle || "Marvel"}" (Página ${body.pageNumber || "?"}) para: "${targetName}".`,
        "Retorne a FICHA TÉCNICA VERDADEIRA e precisa deste personagem em JSON:",
        "- `name`: nome principal de herói/vilão em PT-BR",
        "- `realName`: nome civil completo",
        "- `originalName`: nome original em inglês",
        "- `alignment`: 'Herói', 'Vilão', 'Anti-herói' ou 'Aliado'",
        "- `teams`: até 4 equipes/afiliações principais",
        "- `powers`: 3 a 5 poderes/habilidades principais",
        "- `firstAppearance`: revista e ano da 1ª aparição",
        "- `bio`: 2 a 3 frases objetivas SEM SPOILERS futuros",
        "- `roleInScene`: 1 frase curta situando quem ele é no contexto desta série/HQ (sem spoilers)",
        "- `alternatives`: 2 a 3 outros personagens relacionados/parecidos (caso o leitor queira explorar ou corrigir novamente).",
      ].join("\n");

      const lookupResult = await callGeminiWithFallback({
        apiKey,
        parts: [{ text: lookupPrompt }],
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING" },
            realName: { type: "STRING" },
            originalName: { type: "STRING" },
            alignment: {
              type: "STRING",
              enum: ["Herói", "Vilão", "Anti-herói", "Aliado"],
            },
            teams: { type: "ARRAY", items: { type: "STRING" } },
            powers: { type: "ARRAY", items: { type: "STRING" } },
            firstAppearance: { type: "STRING" },
            bio: { type: "STRING" },
            roleInScene: { type: "STRING" },
            alternatives: { type: "ARRAY", items: { type: "STRING" } },
          },
          required: [
            "name",
            "realName",
            "originalName",
            "alignment",
            "teams",
            "powers",
            "firstAppearance",
            "bio",
            "roleInScene",
            "alternatives",
          ],
        },
        temperature: 0.2,
      });

      if (!lookupResult.ok) {
        return NextResponse.json(
          { error: lookupResult.error || "Erro ao buscar ficha técnica." },
          { status: lookupResult.status }
        );
      }

      const c = JSON.parse(lookupResult.text) as Partial<ScannedCharacter>;
      return NextResponse.json({
        character: {
          name: (c.name || targetName).trim(),
          realName: (c.realName || "Desconhecido").trim(),
          originalName: (c.originalName || targetName).trim(),
          alignment: c.alignment || "Herói",
          teams: Array.isArray(c.teams) ? c.teams.slice(0, 5) : [],
          powers: Array.isArray(c.powers) ? c.powers.slice(0, 6) : [],
          firstAppearance: (c.firstAppearance || "Clássico Marvel").trim(),
          bio: (c.bio || "").trim(),
          roleInScene: (c.roleInScene || "").trim(),
          alternatives: Array.isArray(c.alternatives)
            ? c.alternatives.slice(0, 4)
            : [],
        },
        model: lookupResult.model,
      });
    }

    if (!body.imageBase64 || body.imageBase64.length < 100) {
      return NextResponse.json(
        { error: "Imagem da página ausente ou inválida." },
        { status: 400 }
      );
    }

    const prompt = [
      "Você é um especialista enciclopédico em quadrinhos da Marvel Comics, respondendo em Português do Brasil (PT-BR).",
      `HQ atual: "${body.comicTitle || "Desconhecida"}" (Página ${body.pageNumber || "?"}).`,
      "Faça um SCAN VISUAL COMPLETO desta página e identifique TODOS os personagens reconhecíveis (incluindo se esta for uma página de ELENCO / CAST / RECAP com retratos e nomes da equipe!).",
      "REGRAS ESTRITAS:",
      "1. Se um personagem aparecer várias vezes em quadros diferentes nesta página, liste-o APENAS UMA VEZ usando o quadro/retrato onde o rosto dele aparece mais nítido.",
      "2. Se esta for uma página de ELENCO (Cast / Equipe), marque `isCastPage: true` e detecte CADA retrato/personagem listado na página com sua `box_2d` exata!",
      "3. Para cada personagem, retorne `box_2d = [ymin, xmin, ymax, xmax]` (inteiros 0–1000) envolvendo o rosto/busto do personagem (para posicionar o marcador clicável exatamente em cima dele!).",
      "4. Preencha a ficha técnica em PT-BR: `name` (nome de herói/vilão em PT-BR), `realName` (nome civil), `originalName` (nome em inglês), `alignment` ('Herói', 'Vilão', 'Anti-herói' ou 'Aliado'), `teams` (até 4 equipes), `powers` (3 a 5 poderes/habilidades), `firstAppearance` (revista e ano), `bio` (2 a 3 frases objetivas SEM SPOILERS futuros), `roleInScene` (1 frase curta sobre o papel dele nesta página ou na equipe), e `alternatives` (2 a 4 nomes de outros personagens Marvel visualmente parecidos ou da mesma equipe caso haja dúvida na identificação).",
      "5. Se não houver nenhum personagem identificável na página, retorne `characters: []`.",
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
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          isCastPage: { type: "BOOLEAN" },
          characters: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                name: { type: "STRING" },
                realName: { type: "STRING" },
                originalName: { type: "STRING" },
                alignment: {
                  type: "STRING",
                  enum: ["Herói", "Vilão", "Anti-herói", "Aliado"],
                },
                teams: { type: "ARRAY", items: { type: "STRING" } },
                powers: { type: "ARRAY", items: { type: "STRING" } },
                firstAppearance: { type: "STRING" },
                bio: { type: "STRING" },
                roleInScene: { type: "STRING" },
                alternatives: { type: "ARRAY", items: { type: "STRING" } },
                box_2d: {
                  type: "ARRAY",
                  items: { type: "INTEGER" },
                  description: "[ymin, xmin, ymax, xmax] 0-1000 around face/bust",
                },
              },
              required: [
                "name",
                "realName",
                "originalName",
                "alignment",
                "teams",
                "powers",
                "firstAppearance",
                "bio",
                "roleInScene",
                "box_2d",
              ],
            },
          },
        },
        required: ["isCastPage", "characters"],
      },
      temperature: 0.2,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error || "Erro ao escanear personagens." },
        { status: result.status }
      );
    }

    const parsed = JSON.parse(result.text) as {
      isCastPage?: boolean;
      characters?: Array<{
        name?: string;
        realName?: string;
        originalName?: string;
        alignment?: ScannedCharacter["alignment"];
        teams?: string[];
        powers?: string[];
        firstAppearance?: string;
        bio?: string;
        roleInScene?: string;
        alternatives?: string[];
        box_2d?: number[];
      }>;
    };

    const characters: ScannedCharacter[] = [];
    for (const c of parsed.characters || []) {
      const box = c.box_2d;
      if (!c.name || !Array.isArray(box) || box.length !== 4) continue;
      const ymin = Math.max(0, Math.min(1000, Number(box[0]))) / 1000;
      const xmin = Math.max(0, Math.min(1000, Number(box[1]))) / 1000;
      const ymax = Math.max(0, Math.min(1000, Number(box[2]))) / 1000;
      const xmax = Math.max(0, Math.min(1000, Number(box[3]))) / 1000;
      const w = Math.max(0.05, xmax - xmin);
      const h = Math.max(0.05, ymax - ymin);

      characters.push({
        name: c.name.trim(),
        realName: (c.realName || "Desconhecido").trim(),
        originalName: (c.originalName || c.name).trim(),
        alignment: c.alignment || "Herói",
        teams: Array.isArray(c.teams) ? c.teams.slice(0, 5) : [],
        powers: Array.isArray(c.powers) ? c.powers.slice(0, 6) : [],
        firstAppearance: (c.firstAppearance || "Clássico Marvel").trim(),
        bio: (c.bio || "").trim(),
        roleInScene: (c.roleInScene || "").trim(),
        alternatives: Array.isArray(c.alternatives)
          ? c.alternatives.filter(Boolean).slice(0, 4)
          : [],
        x: xmin,
        y: ymin,
        w,
        h,
      });
    }

    return NextResponse.json({
      isCastPage: Boolean(parsed.isCastPage),
      characters,
      model: result.model,
    });
  } catch (err) {
    console.error("Erro em /api/ai/scan-characters:", err);
    return NextResponse.json(
      { error: "Erro ao escanear personagens da página." },
      { status: 500 }
    );
  }
}
