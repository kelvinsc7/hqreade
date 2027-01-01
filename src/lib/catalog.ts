import type { ComicFormat } from "@/lib/drive";

export type EraId =
  | "ouro"
  | "prata"
  | "bronze"
  | "moderna"
  | "anos-2000"
  | "anos-2010"
  | "atual"
  | "sem-data";

export type CatalogCategory = "heroi" | "equipe" | "saga" | "especial";

export interface EraMeta {
  id: EraId;
  label: string;
  shortLabel: string;
  years: string;
  accent: string;
}

export const ERAS: EraMeta[] = [
  {
    id: "ouro",
    label: "Era de Ouro",
    shortLabel: "Ouro",
    years: "1939–1955",
    accent: "text-amber-300 bg-amber-500/15 border-amber-500/30",
  },
  {
    id: "prata",
    label: "Era de Prata",
    shortLabel: "Prata",
    years: "1956–1969",
    accent: "text-slate-200 bg-slate-400/15 border-slate-400/30",
  },
  {
    id: "bronze",
    label: "Era de Bronze",
    shortLabel: "Bronze",
    years: "1970–1985",
    accent: "text-orange-300 bg-orange-500/15 border-orange-500/30",
  },
  {
    id: "moderna",
    label: "Era Moderna",
    shortLabel: "Moderna",
    years: "1986–1999",
    accent: "text-purple-300 bg-purple-500/15 border-purple-500/30",
  },
  {
    id: "anos-2000",
    label: "Anos 2000",
    shortLabel: "2000s",
    years: "2000–2009",
    accent: "text-sky-300 bg-sky-500/15 border-sky-500/30",
  },
  {
    id: "anos-2010",
    label: "Anos 2010",
    shortLabel: "2010s",
    years: "2010–2019",
    accent: "text-rose-300 bg-rose-500/15 border-rose-500/30",
  },
  {
    id: "atual",
    label: "Era Atual",
    shortLabel: "2020+",
    years: "2020–Atual",
    accent: "text-emerald-300 bg-emerald-500/15 border-emerald-500/30",
  },
  {
    id: "sem-data",
    label: "Sem data identificada",
    shortLabel: "Sem data",
    years: "—",
    accent: "text-zinc-400 bg-zinc-800 border-zinc-700",
  },
];

export const ERA_MAP: Record<EraId, EraMeta> = Object.fromEntries(
  ERAS.map((e) => [e.id, e])
) as Record<EraId, EraMeta>;

export interface CatalogFile {
  id: string;
  /** Nome do arquivo */
  n: string;
  /** Formato */
  f: ComicFormat;
  /** Tamanho em bytes */
  s: number;
  /** 1 se tem thumbnail no Drive */
  t: number;
}

export interface CatalogSeries {
  id: string;
  title: string;
  group: string;
  bucket: string;
  category: CatalogCategory;
  year: number | null;
  era: EraId;
  path: string[];
  count: number;
  coverId: string;
  files: CatalogFile[];
}

export interface CatalogStats {
  generatedAt: string;
  rootFolderId: string;
  totalFoldersScanned: number;
  totalSeries: number;
  totalFiles: number;
  withYear: number;
  withoutYear: number;
  byCategory: Record<CatalogCategory, number>;
  byEra: Record<EraId, number>;
}

export interface CatalogData {
  stats: CatalogStats;
  series: CatalogSeries[];
}

export interface MatchedCatalogIssue {
  file: CatalogFile;
  series: CatalogSeries;
}

const CATALOG_CACHE_NAME = "hqread-catalog-v1";
const CATALOG_URL = "/catalog.json";

let cachedCatalogData: CatalogData | null = null;
let inFlightCatalogPromise: Promise<CatalogData | null> | null = null;

async function readCatalogFromBrowserCache(): Promise<CatalogData | null> {
  if (typeof window === "undefined" || !("caches" in window)) return null;
  try {
    const cache = await caches.open(CATALOG_CACHE_NAME);
    const cachedRes = await cache.match(CATALOG_URL);
    if (!cachedRes || !cachedRes.ok) return null;
    const data = (await cachedRes.json()) as CatalogData;
    if (data && Array.isArray(data.series)) return data;
  } catch {
    // Ignore Cache API errors (e.g. private browsing)
  }
  return null;
}

async function fetchCatalogWithRetry(
  retries = 2
): Promise<CatalogData | null> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(CATALOG_URL, { cache: "no-cache" });
      if (res.ok) {
        const clone = res.clone();
        const data = (await res.json()) as CatalogData;
        if (data && Array.isArray(data.series)) {
          if (typeof window !== "undefined" && "caches" in window) {
            caches
              .open(CATALOG_CACHE_NAME)
              .then((c) => c.put(CATALOG_URL, clone))
              .catch(() => {});
          }
          return data;
        }
      }
    } catch {
      // Transient network / PWA wake-up failure — retry
    }
    if (attempt < retries) {
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  return null;
}

export function loadCatalog(forceRetry = false): Promise<CatalogData | null> {
  if (!forceRetry && cachedCatalogData) {
    return Promise.resolve(cachedCatalogData);
  }
  if (!forceRetry && inFlightCatalogPromise) {
    return inFlightCatalogPromise;
  }

  const run = (async (): Promise<CatalogData | null> => {
    // 1. Se já existe no Cache Storage local do navegador, entrega na hora (instantâneo e funciona offline!)
    //    e atualiza silenciosamente em segundo plano.
    if (!forceRetry) {
      const localCached = await readCatalogFromBrowserCache();
      if (localCached) {
        cachedCatalogData = localCached;
        // Atualização silenciosa em segundo plano
        fetchCatalogWithRetry(0)
          .then((fresh) => {
            if (fresh) cachedCatalogData = fresh;
          })
          .catch(() => {});
        return localCached;
      }
    }

    // 2. Buscar da rede com retry automático (nunca trava em null!)
    const fresh = await fetchCatalogWithRetry(2);
    if (fresh) {
      cachedCatalogData = fresh;
      return fresh;
    }

    // 3. Fallback final: tentar ler do cache local mesmo em forceRetry
    const fallbackCached = await readCatalogFromBrowserCache();
    if (fallbackCached) {
      cachedCatalogData = fallbackCached;
      return fallbackCached;
    }

    return null;
  })().finally(() => {
    inFlightCatalogPromise = null;
  });

  inFlightCatalogPromise = run;
  return run;
}

function norm(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function extractIssueNumber(label: string): { isAnnual: boolean; num: number | null } {
  const n = norm(label);
  const isAnnual = n.includes("anual") || n.includes("annual");
  const hashMatch = n.match(/#\s*0*(\d+)/);
  if (hashMatch) return { isAnnual, num: Number(hashMatch[1]) };
  const numMatch = n.match(/\b0*(\d+)\b/);
  if (numMatch) return { isAnnual, num: Number(numMatch[1]) };
  return { isAnnual, num: null };
}

function findFileByIssueNumber(
  files: CatalogFile[],
  targetNum: number | null,
  isAnnual: boolean
): CatalogFile | null {
  if (targetNum === null) return files[0] || null;

  for (const file of files) {
    const fn = norm(file.n);
    const fileIsAnnual = fn.includes("anual") || fn.includes("annual");
    if (isAnnual !== fileIsAnnual) continue;

    // Padrões comuns: "Capítulo 16", "00", "01", "#016", "V1-001", "01-de-05"
    const capMatch = fn.match(/(?:capitulo|cap\.?|edicao|#|issue)\s*0*(\d+)\b/);
    if (capMatch && Number(capMatch[1]) === targetNum) return file;

    const bareMatch = fn.match(/^0*(\d+)(?:\.(pdf|cbr|cbz))?$/);
    if (bareMatch && Number(bareMatch[1]) === targetNum) return file;

    const vMatch = fn.match(/v\d+[-_\s]+0*(\d+)\b/);
    if (vMatch && Number(vMatch[1]) === targetNum) return file;

    const endNumMatch = fn.match(/[-_\s]0*(\d+)(?:[-_\s]|(?:\.(pdf|cbr|cbz))?$)/);
    if (endNumMatch && Number(endNumMatch[1]) === targetNum) return file;
  }

  return null;
}

/**
 * Cruza uma edição da planilha de Sagas (ex: "Os Vingadores v5 (2014)" + "#16")
 * com o arquivo exato correspondente dentro do catálogo do Google Drive.
 */
export function matchSagaIssueToCatalog(
  seriesName: string,
  issueLabel: string,
  catalog: CatalogData | null
): MatchedCatalogIssue | null {
  if (!catalog) return null;

  const sNorm = norm(seriesName);
  const iNorm = norm(issueLabel);
  const { isAnnual, num } = extractIssueNumber(issueLabel);

  // 1. Tie-ins específicos nomeados na coluna "Edição" (ex: "Aranha-Verso #01", "Deadpool #01", "2099 #01")
  if (iNorm.includes("deadpool")) {
    const dpSeries = catalog.series.find((s) =>
      norm(s.title).includes("secretas guerras secretas do deadpool")
    );
    if (dpSeries) {
      const f = findFileByIssueNumber(dpSeries.files, num, isAnnual);
      if (f) return { file: f, series: dpSeries };
    }
  }

  if (iNorm.includes("2099")) {
    const s2099 = catalog.series.find(
      (s) => norm(s.group) === "guerras secretas" && norm(s.title).includes("2099")
    );
    if (s2099) {
      const f = findFileByIssueNumber(s2099.files, num, isAnnual);
      if (f) return { file: f, series: s2099 };
    }
  }

  if (iNorm.includes("aranha-verso") || iNorm.includes("aranhaverso")) {
    const sSpider = catalog.series.find(
      (s) =>
        norm(s.group) === "guerras secretas" &&
        norm(s.title).includes("universo-aranha")
    );
    if (sSpider) {
      const f = findFileByIssueNumber(sSpider.files, num, isAnnual);
      if (f) return { file: f, series: sSpider };
    }
  }

  // 2. Séries principais da fase Hickman / Guerras Secretas (2015)
  let candidateSeries: CatalogSeries[] = [];

  if (sNorm.includes("novos vingadores") && (sNorm.includes("2013") || sNorm.includes("v3"))) {
    candidateSeries = catalog.series.filter(
      (s) =>
        norm(s.group) === "vingadores" &&
        norm(s.title).includes("novos vingadores") &&
        s.year === 2013
    );
  } else if (
    sNorm.includes("vingadores") &&
    !sNorm.includes("novos") &&
    (sNorm.includes("2014") || sNorm.includes("2013") || sNorm.includes("v5"))
  ) {
    candidateSeries = catalog.series.filter(
      (s) => norm(s.group) === "vingadores" && norm(s.title) === "2013"
    );
  } else if (sNorm.includes("infinito") && sNorm.includes("2013")) {
    candidateSeries = catalog.series.filter(
      (s) =>
        norm(s.group) === "infinito" &&
        norm(s.title).includes("infinito (2013)") &&
        !norm(s.title).includes("preludio")
    );
  } else if (sNorm.includes("guerras secretas") && sNorm.includes("2015")) {
    // Os capítulos principais de Guerras Secretas 2015 ficam distribuídos nas pastas raiz 01..07
    candidateSeries = catalog.series.filter(
      (s) =>
        norm(s.group) === "guerras secretas" &&
        s.year === 2015 &&
        s.path.length <= 4
    );
  } else {
    // 3. Matching genérico para qualquer outra saga futura
    const yearMatch = sNorm.match(/\b(19\d{2}|20\d{2})\b/);
    const targetYear = yearMatch ? Number(yearMatch[1]) : null;
    const baseName = sNorm
      .replace(/\(\d{4}\)/g, "")
      .replace(/\bv\d+\b/g, "")
      .replace(/^(os|as|o|a)\s+/, "")
      .trim();

    candidateSeries = catalog.series.filter((s) => {
      const full = norm(`${s.group} ${s.title}`);
      const matchesName = baseName.length >= 3 && full.includes(baseName);
      if (!matchesName) return false;
      if (targetYear && s.year) return Math.abs(s.year - targetYear) <= 1;
      return true;
    });
  }

  for (const s of candidateSeries) {
    const f = findFileByIssueNumber(s.files, num, isAnnual);
    if (f) return { file: f, series: s };
  }

  return null;
}
