import { NextRequest, NextResponse } from "next/server";
import JSZip from "jszip";

export const DEFAULT_SAGAS_SHEET_ID = "1ZICagg4oeYOseHw2jeSxTbmF_nJFnYYn";

export type SagaStatus = "Lido" | "Lendo" | "Não Lido" | "Pulado";

export interface SagaIssue {
  order: number;
  act: string;
  series: string;
  issue: string;
  type: "Principal" | "Opcional";
  status: SagaStatus;
  rating?: number;
  notes?: string;
}

export interface SagaExtra {
  id: string;
  series: string;
  issue: string;
  category: string;
  status: SagaStatus;
  notes?: string;
}

export interface SagasResponse {
  fileId: string;
  title: string;
  subtitle: string;
  acts: string[];
  seriesList: string[];
  issues: SagaIssue[];
  extras: SagaExtra[];
}

function resolveApiKey(request: NextRequest): string | null {
  const headerKey = request.headers.get("x-drive-api-key")?.trim();
  if (headerKey) return headerKey;
  const envKey = process.env.GOOGLE_DRIVE_API_KEY?.trim();
  return envKey || null;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .trim();
}

function normalizeStatus(raw: string): SagaStatus {
  const lower = raw.toLowerCase().trim();
  if (lower === "lido") return "Lido";
  if (lower === "lendo") return "Lendo";
  if (lower === "pulado") return "Pulado";
  return "Não Lido";
}

function parseSheetRows(
  xml: string,
  sharedStrings: string[]
): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  const rowMatches = xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g);

  for (const rowMatch of rowMatches) {
    const rowObj: Record<string, string> = {};
    const cellMatches = rowMatch[1].matchAll(
      /<c r="([A-Z]+)\d+"([^>]*)>([\s\S]*?)<\/c>/g
    );

    for (const c of cellMatches) {
      const col = c[1];
      const attrs = c[2];
      const body = c[3];
      const vMatch = body.match(/<v>([\s\S]*?)<\/v>/);
      const tMatches = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)];

      let val = "";
      if (attrs.includes('t="s"') && vMatch) {
        val = sharedStrings[Number(vMatch[1])] || "";
      } else if (tMatches.length > 0) {
        val = tMatches.map((m) => m[1]).join("");
      } else if (vMatch) {
        val = vMatch[1];
      }

      if (val) {
        rowObj[col] = decodeXmlEntities(val);
      }
    }

    if (Object.keys(rowObj).length > 0) {
      rows.push(rowObj);
    }
  }

  return rows;
}

export async function GET(request: NextRequest) {
  const apiKey = resolveApiKey(request);
  const fileId =
    request.nextUrl.searchParams.get("fileId")?.trim() ||
    DEFAULT_SAGAS_SHEET_ID;

  try {
    let buffer: ArrayBuffer | null = null;

    // 1. Tentar baixar o .xlsx via Google Drive API (se tiver API Key)
    if (apiKey) {
      const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true&key=${encodeURIComponent(apiKey)}`;
      const driveRes = await fetch(driveUrl, { next: { revalidate: 300 } });
      if (driveRes.ok) {
        buffer = await driveRes.arrayBuffer();
      }
    }

    // 2. Fallback: exportar como .xlsx público do Google Sheets
    if (!buffer) {
      const exportUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(fileId)}/export?format=xlsx`;
      const exportRes = await fetch(exportUrl, {
        redirect: "follow",
        next: { revalidate: 300 },
      });
      if (exportRes.ok) {
        buffer = await exportRes.arrayBuffer();
      }
    }

    if (!buffer) {
      return NextResponse.json(
        {
          error:
            "Não foi possível carregar a planilha de Sagas. Verifique se ela está pública no Google Drive.",
        },
        { status: 400 }
      );
    }

    const zip = await JSZip.loadAsync(buffer);

    const wbFile = zip.file("xl/workbook.xml");
    if (!wbFile) {
      return NextResponse.json(
        { error: "Arquivo de planilha inválido (workbook.xml ausente)." },
        { status: 400 }
      );
    }

    const wbXml = await wbFile.async("string");
    const sheets = [
      ...wbXml.matchAll(/<sheet[^>]+name="([^"]+)"[^>]+sheetId="([^"]+)"/g),
    ].map((m, idx) => ({ name: decodeXmlEntities(m[1]), index: idx + 1 }));

    const ssFile = zip.file("xl/sharedStrings.xml");
    const sharedStrings = ssFile
      ? [...(await ssFile.async("string")).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(
          (m) =>
            [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)]
              .map((t) => t[1])
              .join("")
        )
      : [];

    let title = "Guia de Leitura — Sagas";
    let subtitle = "Ordem cronológica de leitura";
    const issues: SagaIssue[] = [];
    const extras: SagaExtra[] = [];

    // Ler título da aba Resumo (se existir)
    const resumoSheet = sheets.find((s) =>
      s.name.toLowerCase().includes("resumo")
    );
    if (resumoSheet) {
      const resumoFile = zip.file(`xl/worksheets/sheet${resumoSheet.index}.xml`);
      if (resumoFile) {
        const rows = parseSheetRows(await resumoFile.async("string"), sharedStrings);
        if (rows[0]?.B) title = rows[0].B;
        if (rows[1]?.B) subtitle = rows[1].B;
      }
    }

    // Ler aba "Guia de Leitura" (ou a segunda aba / primeira com coluna Nº)
    const guiaSheet =
      sheets.find((s) => s.name.toLowerCase().includes("guia")) ||
      sheets[1] ||
      sheets[0];

    if (guiaSheet) {
      const guiaFile = zip.file(`xl/worksheets/sheet${guiaSheet.index}.xml`);
      if (guiaFile) {
        const rows = parseSheetRows(await guiaFile.async("string"), sharedStrings);
        for (const row of rows) {
          const orderNum = Number(row.A);
          if (!Number.isFinite(orderNum) || orderNum <= 0 || !row.C) continue;

          const ratingNum = row.H ? Number(row.H) : undefined;
          issues.push({
            order: Math.round(orderNum),
            act: row.B || "Geral",
            series: row.C,
            issue: row.D || "",
            type:
              (row.E || "").toLowerCase().includes("opc")
                ? "Opcional"
                : "Principal",
            status: normalizeStatus(row.F || ""),
            rating:
              ratingNum !== undefined && Number.isFinite(ratingNum)
                ? ratingNum
                : undefined,
            notes: row.J || undefined,
          });
        }
      }
    }

    // Ler aba "Extras e Tie-ins"
    const extrasSheet = sheets.find((s) =>
      s.name.toLowerCase().includes("extra")
    );
    if (extrasSheet) {
      const extrasFile = zip.file(`xl/worksheets/sheet${extrasSheet.index}.xml`);
      if (extrasFile) {
        const rows = parseSheetRows(await extrasFile.async("string"), sharedStrings);
        let extraIdx = 0;
        for (const row of rows) {
          if (
            !row.A ||
            !row.B ||
            row.A.toLowerCase().includes("série") ||
            row.A.toLowerCase().includes("extras")
          ) {
            continue;
          }
          extraIdx += 1;
          extras.push({
            id: `extra-${extraIdx}`,
            series: row.A,
            issue: row.B,
            category: row.C || "Extra",
            status: normalizeStatus(row.D || ""),
            notes: row.H || undefined,
          });
        }
      }
    }

    const acts = Array.from(new Set(issues.map((i) => i.act)));
    const seriesList = Array.from(new Set(issues.map((i) => i.series)));

    const payload: SagasResponse = {
      fileId,
      title,
      subtitle,
      acts,
      seriesList,
      issues,
      extras,
    };

    return NextResponse.json(payload);
  } catch (err) {
    console.error("Erro na rota /api/sagas:", err);
    return NextResponse.json(
      { error: "Erro ao processar a planilha de Sagas." },
      { status: 500 }
    );
  }
}
