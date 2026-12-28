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
      imageBase64?: string;
      mimeType?: string;
      comicTitle?: string;
      pageNumber?: number;
    };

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
      "4. Preencha a ficha técnica em PT-BR: `name` (nome de herói/vilão em PT-BR), `realName` (nome civil), `originalName` (nome em inglês), `alignment` ('Herói', 'Vilão', 'Anti-herói' ou 'Aliado'), `teams` (até 4 equipes), `powers` (3 a 5 poderes/habilidades), `firstAppearance` (revista e ano), `bio` (2 a 3 frases objetivas SEM SPOILERS futuros), `roleInScene` (1 frase curta sobre o papel dele nesta página ou na equipe).",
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
