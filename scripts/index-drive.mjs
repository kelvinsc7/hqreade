import fs from "node:fs";
import path from "node:path";

// Carregar .env.local manualmente para rodar com node puro
const envPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
    }
  }
}

const API_KEY = process.env.GOOGLE_DRIVE_API_KEY?.trim();
const ROOT_FOLDER_ID =
  process.env.NEXT_PUBLIC_DEFAULT_DRIVE_FOLDER_ID?.trim() ||
  "1wE5ePfzZkIHa-RADBEpkB_FWAJowI2K6";

if (!API_KEY) {
  console.error("Erro: GOOGLE_DRIVE_API_KEY não encontrada em .env.local");
  process.exit(1);
}

const DRIVE_API = "https://www.googleapis.com/drive/v3/files";
const CONCURRENCY = 8;

function detectFormat(name, mimeType = "") {
  const lower = name.toLowerCase().trim();
  if (lower.endsWith(".cbr")) return "cbr";
  if (lower.endsWith(".cbz")) return "cbz";
  if (lower.endsWith(".pdf")) return "pdf";
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType.includes("rar") || mimeType.includes("cbr")) return "cbr";
  if (mimeType.includes("cbz")) return "cbz";
  return null;
}

async function fetchJsonWithRetry(url, retries = 4) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url);
      if (res.status === 429 || res.status >= 500) {
        const wait = 600 * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 150)}`);
      }
      return await res.json();
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
}

async function listFolderChildren(folderId) {
  const items = [];
  let pageToken = null;
  let pages = 0;

  do {
    const safeId = folderId.replace(/'/g, "\\'");
    const q = encodeURIComponent(`'${safeId}' in parents and trashed = false`);
    const fields = encodeURIComponent(
      "nextPageToken,files(id,name,mimeType,size,hasThumbnail,shortcutDetails(targetId,targetMimeType))"
    );
    let url = `${DRIVE_API}?q=${q}&fields=${fields}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true&key=${encodeURIComponent(API_KEY)}`;
    if (pageToken) {
      url += `&pageToken=${encodeURIComponent(pageToken)}`;
    }
    const data = await fetchJsonWithRetry(url);
    if (data.files) items.push(...data.files);
    pageToken = data.nextPageToken || null;
    pages += 1;
  } while (pageToken && pages < 30);

  return items;
}

// Mapa curado de anos de publicação de sagas, eventos e fases clássicas da Marvel
// que frequentemente não trazem o ano no nome da pasta
const KNOWN_YEARS = [
  [/saga da f[eê]nix negra/i, 1980],
  [/guerras secretas.*\bii\b/i, 1985],
  [/guerras secretas.*\b1984\b/i, 1984],
  [/desafio infinito/i, 1991],
  [/marvels\b/i, 1994],
  [/marvel ru[ií]nas/i, 1995],
  [/marvel vs\.?\s*dc/i, 1996],
  [/origens fant[aá]sticas/i, 1996],
  [/vingadores eternamente/i, 1998],
  [/marvel 1602/i, 2003],
  [/dinastia m\b/i, 2005],
  [/jovens vingadores/i, 2005],
  [/marvel zombies/i, 2005],
  [/aniquila[cç][aã]o\b/i, 2006],
  [/guerra civil\b/i, 2006],
  [/illuminati/i, 2006],
  [/a iniciativa/i, 2007],
  [/guerra silenciosa/i, 2007],
  [/invas[aã]o secreta/i, 2008],
  [/reinado sombrio/i, 2009],
  [/o cerco\b/i, 2010],
  [/ess[eê]ncia do medo/i, 2011],
  [/terra das sombras/i, 2010],
  [/academia vingadores/i, 2010],
  [/a cruzada das crian[cç]as/i, 2010],
  [/ilha-?aranha/i, 2011],
  [/vingadores vs\.?\s*x\s*-?\s*men/i, 2012],
  [/arena vingadores/i, 2012],
  [/era de ultron/i, 2013],
  [/\binfinito\b/i, 2013],
  [/pecado original/i, 2014],
  [/\beixo\b/i, 2014],
  [/aranhaverso/i, 2014],
  [/guerras secretas/i, 2015],
  [/a-force/i, 2015],
  [/nov[ií]ssima diferent[ií]ssima marvel/i, 2015],
  [/supremos/i, 2015],
  [/campe[oõ]es/i, 2016],
  [/imp[eé]rio secreto/i, 2017],
  [/ressurxion/i, 2017],
  [/venomverse/i, 2017],
  [/aranha-?geddon/i, 2018],
  [/asgardianos da gal[aá]xia/i, 2018],
  [/a guerra dos reinos/i, 2019],
  [/carnificina absoluta|culto ao carnificina/i, 2019],
  [/cont[aá]gio/i, 2019],
  [/\bempyre\b/i, 2020],
  [/rei de preto/i, 2020],
  [/atl[aâ]ntida ataca/i, 2020],
  [/her[oó]is renascem/i, 2021],
  [/dark ages/i, 2021],
  [/darkhold/i, 2021],
  [/reinado diab[oó]lico/i, 2021],
  [/a [uú]ltima aniquila[cç][aã]o/i, 2021],
  [/guerra sinistra/i, 2021],
  [/infinitos destinos/i, 2021],
  [/timeless/i, 2021],
  [/dia do julgamento/i, 2022],
  [/darkweb/i, 2022],
  [/torneio do caos/i, 2023],
  [/dinastia kang/i, 2001],
  [/de volta ao lar/i, 2001],
  [/cidade em guerra/i, 2019],
  [/ben re[il]ly/i, 1995],
  [/punk-?aranha/i, 2022],
  [/fund[aã]o futuro|funda[cç][aã]o futuro/i, 2011],
  [/fugitivos/i, 2003],
  [/guerreiros de teia/i, 2015],
  [/a can[cç][aã]o da f[eê]nix/i, 2021],
  [/a hist[oó]ria do universo marvel/i, 2019],
  [/a maldi[cç][aã]o do homem-?coisa/i, 2021],
  [/as poderosas valqu[ií]ria/i, 2021],
  [/retorno das valquir/i, 2021],
  [/esp[ií]ritos da vingan[cç]a/i, 2017],
  [/filhos da meia-?noite/i, 2022],
  [/guarda invernal/i, 2021],
  [/for[cç]a de ataque/i, 2019],
  [/the marvels/i, 2021],
  [/wakanda para sempre/i, 2018],
  [/ultimato/i, 2009],

  // === ERA DE OURO & PRATA ===
  [/strange tales/i, 1951],
  [/quarteto fant[aá]stico.*vol\.?\s*1\b/i, 1961],
  [/amazing spider-?man/i, 1963],
  [/demolidor.*volume\s*0?1\b/i, 1964],
  [/thor.*volume\s*0?1\b/i, 1966],
  [/doutor estranho.*volume\s*0?1\b/i, 1968],

  // === ERA DE BRONZE (1970-1985) ===
  [/marvel spotlight/i, 1971],
  [/lobisomen.*volume\s*0?1\b/i, 1972],
  [/doutor estranho.*volume\s*0?2\b/i, 1974],
  [/homem\s*coisa.*volume\s*0?1\b/i, 1974],
  [/espada selvagem de conan/i, 1974],
  [/punho de ferro.*volume\s*0?1\b/i, 1975],
  [/mestre do kung fu/i, 1974],
  [/selvagem mulher hulk/i, 1980],
  [/cristal.*volume\s*0?1\b/i, 1981],
  [/deus ama.*homem mata/i, 1982],
  [/falc[aã]o.*volume\s*0?1\b/i, 1983],
  [/hawkeye.*volume\s*0?1\b/i, 1983],

  // === ERA MODERNA (1986-1999) ===
  [/a queda de murdock/i, 1986],
  [/justiceiro.*volume\s*0?1\b/i, 1986],
  [/a queda dos mutantes/i, 1988],
  [/surfista prateado.*par[aá]bola/i, 1988],
  [/controle de danos.*volume\s*0?1\b/i, 1989],
  [/sensacional mulher hulk/i, 1989],
  [/justiceiro e capit[aã]o am[eé]rica/i, 1992],
  [/protetor letal/i, 1993],
  [/dentes-?de-?sabre.*volume\s*0?1\b/i, 1993],
  [/hawkeye.*volume\s*0?2\b/i, 1994],
  [/a saga do clone/i, 1994],
  [/massacre/i, 1996],
  [/opera[cç][aã]o toler[aâ]ncia zero/i, 1997],
  [/marvel knight/i, 1998],
  [/superman.*quarteto fant[aá]stico/i, 1999],
  [/espetacular homem-?aranha v2\b/i, 1999],
  [/blade.*volume\s*0?2\b/i, 1998],

  // === ANOS 2000 (2000-2009) ===
  [/ultimate spider-?man/i, 2000],
  [/homem-?aranha azul/i, 2002],
  [/mekanix/i, 2002],
  [/ultimate quarteto fant[aá]stico/i, 2004],
  [/novos x-?men.*volume\s*2\b/i, 2004],
  [/capit[aã]o am[eé]rica e falc[aã]o/i, 2004],
  [/homem-?aranha.*tocha humana/i, 2005],
  [/homem-?aranha.*india/i, 2005],
  [/homem-?aranha.*o outro/i, 2005],
  [/pantera negra.*volume\s*0?4\b/i, 2005],
  [/adapta[cç][aã]o oficial do filme/i, 2005],
  [/sentinela.*volume\s*2\b/i, 2005],
  [/blade.*volume\s*0?3\b/i, 2006],
  [/di[aá]rio de guerra/i, 2006],
  [/morre uma lenda/i, 2007],
  [/surfista prateado requiem/i, 2007],
  [/o renascer dos deuses/i, 2007],
  [/hulk.*volume\s*0?2\b/i, 2008],
  [/punho de ferro.*volume\s*0?2\b/i, 2008],
  [/fl[aâ]mulas de nossos pais/i, 2008],
  [/capit[aã]o am[eé]rica.*renascido/i, 2009],
  [/guerra messi[aâ]nica/i, 2009],
  [/deadpool.*team-?up/i, 2009],

  // === ANOS 2010 (2010-2019) ===
  [/tropa deadpool/i, 2010],
  [/segundo advento/i, 2010],
  [/o nome da rosa/i, 2010],
  [/criador de vi[uú]vas/i, 2010],
  [/por asgard/i, 2010],
  [/thor.*ultimate comics/i, 2010],
  [/demolidor.*volume\s*0?3\b/i, 2011],
  [/cisma/i, 2011],
  [/demolidor.*renascido/i, 2011],
  [/eternamente aliados/i, 2011],
  [/mata o universo marvel/i, 2012],
  [/fabulosos vingadores/i, 2012],
  [/thunderbolts.*volume\s*2\b/i, 2012],
  [/nova.*volume\s*5\b/i, 2013],
  [/demolidor.*volume\s*4\b/i, 2014],
  [/espetacular homem-?aranha v3\b/i, 2014],
  [/assassina de asgard/i, 2014],
  [/um deus ouvindo/i, 2014],
  [/homem-?aranha.*sem limites/i, 2014],
  [/capit[aã]o am[eé]rica.*sam wilson/i, 2015],
  [/nov[ií]ssimo e incompar[aá]veis vingadores/i, 2015],
  [/spider-?gwen.*volume\s*1\b/i, 2015],
  [/spider-?gwen.*volume\s*2\b/i, 2015],
  [/kitty pryde.*senhor das estrelas/i, 2015],
  [/marvel's jessica jones/i, 2015],
  [/caminho das bruxas/i, 2015],
  [/patsy walker/i, 2015],
  [/nova.*volume\s*6\b/i, 2015],
  [/homem de ferro.*internacional/i, 2016],
  [/a incr[ií]vel gwenpool/i, 2016],
  [/inumanos vs x-?men/i, 2016],
  [/morte do x\b/i, 2016],
  [/o mundo de wakanda/i, 2016],
  [/doutora aphra.*volume\s*0?1\b/i, 2016],
  [/nova.*volume\s*7\b/i, 2016],
  [/prel[uú]dios/i, 2017],
  [/realeza/i, 2017],
  [/darth vader.*volume\s*0?2\b/i, 2017],
  [/espetacular homem-?aranha v5\b/i, 2018],
  [/dana[cç][aã]o/i, 2018],
  [/morte dos inumanos/i, 2018],
  [/vingadores.*sem rumo/i, 2018],
  [/sem rendi[cç][aã]o/i, 2018],
  [/vampira\s*&\s*gambit/i, 2018],
  [/imp[eé]rio intergal[aá]tico de wakanda/i, 2018],
  [/ponto cego/i, 2018],
  [/deadpool.*volume\s*0?7\b/i, 2018],
  [/aero/i, 2019],
  [/demolidor.*volume\s*6\b/i, 2019],
  [/poderes dos x\b/i, 2019],
  [/anjos ca[ií]dos/i, 2019],
  [/vingadores.*selvagens.*volume\s*0?1\b/i, 2019],
  [/surfista prateado negro/i, 2019],
  [/valqu[ií]ria/i, 2019],
  [/destemidas/i, 2019],
  [/future fight firsts/i, 2019],
  [/motoqueiro fantasma.*hist[oó]ria marvel/i, 2019],
  [/marvel action/i, 2019],
  [/malvad[aã]o da vizinhan[cç]a/i, 2019],
  [/guerra dos reinos/i, 2019],

  // === ERA ATUAL (2020+) ===
  [/x de espada/i, 2020],
  [/sat[aâ]nicos/i, 2020],
  [/darth vader.*volume\s*0?3\b/i, 2020],
  [/doutora aphra.*volume\s*0?2\b/i, 2020],
  [/star wars.*volume\s*0?3\b/i, 2020],
  [/homem de ferro.*volume\s*0?6\b/i, 2020],
  [/gata negra.*volume\s*0?2\b/i, 2020],
  [/a ascens[aã]o de ultraman/i, 2020],
  [/preto, branco e sangue/i, 2020],
  [/her[oó]is em casa/i, 2020],
  [/marvel vozes/i, 2020],
  [/x-?men \+ quarteto fant[aá]stico/i, 2020],
  [/batalha pela coroa da serpente/i, 2020],
  [/grimm noir/i, 2020],
  [/infinity comics/i, 2021],
  [/a morte do doutor estranho/i, 2021],
  [/carnificina extrema/i, 2021],
  [/os estados unidos do capit[aã]o am[eé]rica/i, 2021],
  [/quarteto fant[aá]stico.*hist[oó]ria de vida/i, 2021],
  [/al[eé]m do limite/i, 2021],
  [/sombra da aranha/i, 2021],
  [/aliens aftermath/i, 2021],
  [/a lenda de shang-?chi/i, 2021],
  [/das terras desoladas/i, 2021],
  [/eternos.*(ascen|celestia|herege)/i, 2021],
  [/imortais x-?men/i, 2022],
  [/demolidor.*volume\s*7\b/i, 2022],
  [/a mulher sem medo/i, 2022],
  [/defensores.*beyond/i, 2022],
  [/vingadores.*selvagens.*volume\s*0?2\b/i, 2022],
  [/gwenverso/i, 2022],
  [/genis vell/i, 2022],
  [/surfista prateado renasce/i, 2022],
  [/f[oó]ton/i, 2022],
  [/na[cç][aã]o vampira/i, 2022],
  [/imp[eé]rio oculto/i, 2022],
  [/x-?celentes/i, 2022],
  [/capit[aã]o am[eé]rica\/homem de ferro/i, 2022],
  [/ms\.?\s*marvel\s*&/i, 2022],
  [/praias conquistadas/i, 2022],
  [/devastados/i, 2022],
  [/pecados de sinistro/i, 2023],
  [/bishop.*escola de guerra/i, 2023],
  [/duende vermelho.*morte vermelha/i, 2023],
  [/adam warlock.*renascimento/i, 2023],
  [/avante vingadores alpha/i, 2023],
  [/carnificina eternamente/i, 2023],
  [/luz fantasma/i, 2023],
  [/dia dos quadrinhos gr[aá]tis/i, 2022],
  [/strange #2/i, 2022],
  [/alvorecer outonal/i, 2022],
  [/c[eé]us em chama/i, 2021],

  // === AUDITORIA FINAL (35 SÉRIES RESTANTES -> 100% COBERTURA) ===
  [/vingadores e defensores/i, 1973],
  [/galactus.*a origem/i, 1983],
  [/punho de khonshu/i, 1985],
  [/marvel especial de natal/i, 1991],
  [/demolidor.*abatedouro/i, 1993],
  [/tramas familiares/i, 1996],
  [/a chave do enigma/i, 1997],
  [/miss[aã]o celestial/i, 2001],
  [/imaginautas/i, 2002],
  [/qual [eé] o pre[cç]o da gl[oó]ria/i, 2003],
  [/hulk vs h[eé]rcules/i, 2008],
  [/colis[aã]o c[oó]smica/i, 2008],
  [/em nome do pai/i, 2008],
  [/o retorno de magia/i, 2008],
  [/x\s*-\s*men.*origens/i, 2008],
  [/marvel digital especial de natal/i, 2009],
  [/thor e os quatro guerreiros/i, 2010],
  [/especial de pato/i, 2015],
  [/homem aranha e seda/i, 2016],
  [/pantera negra.*o bonde/i, 2017],
  [/o despertar da mulher invisivel/i, 2019],
  [/loki a solta/i, 2019],
  [/o nascimento de krakoa/i, 2019],
  [/quem protege meu sono/i, 2020],
  [/o toque da vampira/i, 2020],
  [/lorde da terra selvagem/i, 2021],
  [/miles morales.*namoradinhos/i, 2021],
  [/pantera negra.*legends/i, 2021],
  [/x\s*-\s*men.*planet[aá]rio/i, 2021],
  [/retrocesso c[oó]smico/i, 2022],
  [/pantera negra.*a tribo/i, 2022],
  [/pantera negra.*inconquist[aá]vel/i, 2022],
  [/quarteto fant[aá]stico.*ciclos/i, 2022],
  [/star wars.*revela[cç][oõ]es/i, 2022],
  [/registros mortais/i, 2022],
];

const TEAM_NAMES = new Set([
  "vingadores",
  "x - men",
  "x-men",
  "quarteto fantástico",
  "quarteto futuro",
  "guardiões da galáxia",
  "jovens vingadores",
  "defensores",
  "thunderbolts",
  "eternos",
  "inumanos",
  "fugitivos",
  "campeões",
  "illuminati",
  "supremos (2015)",
  "esquadrão supremo",
  "a-force",
  "agentes da atlas",
  "shield",
  "sword",
  "fundação futuro",
  "asgardianos da galáxia",
  "guarda invernal",
  "força de ataque",
  "filhos da meia-noite",
  "espiritos da vingança",
  "invasores (2019)",
  "tropa gama (2021)",
  "a união (2021)",
  "a ordem negra (2019)",
  "controle de danos",
  "guerreiros de teia",
  "legião dos monstros (2007)",
  "os doze (2008)",
]);

const SPECIAL_NAMES = new Set([
  "star wars",
  "marvel zombies",
  "what if...? (2018)",
  "marvel vs dc",
  "infinity comics",
  "marvel vozes",
  "marvel vozes comunidades",
  "marvel vozes herança",
  "marvel vozes orgulho",
  "marvel vozes: identidade",
  "marvel digital especial de natal",
  "marvel especial de natal",
  "marvel knight",
  "marvel premiere",
  "marvel spotlight vol. 1",
  "marvel team-up super vilões (1975)",
  "strange tales",
  "grandes heróis marvel",
  "future fight firsts",
  "alien",
  "conan",
  "ultraman",
  "drácula",
]);

function extractYearFromPath(pathParts, sampleFileName = "") {
  // 1. Procurar anos explícitos (1939..2026) do mais específico (folha) para o mais geral
  const candidates = [...pathParts].reverse();
  if (sampleFileName) candidates.unshift(sampleFileName);

  for (const part of candidates) {
    // Evitar confundir "2099" (Homem-Aranha 2099) com ano de publicação
    const matches = [...part.matchAll(/\b(19[3-9]\d|20[0-2]\d)\b/g)];
    if (matches.length > 0) {
      const y = Number(matches[0][1]);
      if (y >= 1939 && y <= 2026) return y;
    }
  }

  // 2. Dicionário curado de sagas/fases conhecidas
  const fullPath = pathParts.join(" / ");
  for (const [regex, year] of KNOWN_YEARS) {
    if (regex.test(fullPath)) return year;
  }

  return null;
}

function getEraForYear(year) {
  if (!year) return "sem-data";
  if (year <= 1955) return "ouro";
  if (year <= 1969) return "prata";
  if (year <= 1985) return "bronze";
  if (year <= 1999) return "moderna";
  if (year <= 2009) return "anos-2000";
  if (year <= 2019) return "anos-2010";
  return "atual";
}

function classifyTopGroup(rootBucket, groupName) {
  const lower = groupName.trim().toLowerCase();
  if (SPECIAL_NAMES.has(lower)) return "especial";
  if (rootBucket === "MARVEL INDIVIDUAL") return "heroi";
  if (TEAM_NAMES.has(lower)) return "equipe";
  return "saga";
}

async function main() {
  const enrichOnly = process.argv.includes("--enrich-only");
  const outDir = path.resolve(process.cwd(), "public");
  const outPath = path.join(outDir, "catalog.json");

  if (enrichOnly && fs.existsSync(outPath)) {
    const existing = JSON.parse(fs.readFileSync(outPath, "utf8"));
    for (const s of existing.series) {
      s.category = classifyTopGroup(s.bucket, s.group);
      s.year = extractYearFromPath(s.path, s.files?.[0]?.n || "");
      s.era = getEraForYear(s.year);
    }
    existing.series.sort((a, b) => {
      if (a.year && b.year && a.year !== b.year) return a.year - b.year;
      if (a.year && !b.year) return -1;
      if (!a.year && b.year) return 1;
      return (
        a.group.localeCompare(b.group, "pt-BR", { numeric: true }) ||
        a.title.localeCompare(b.title, "pt-BR", { numeric: true })
      );
    });
    const seriesList = existing.series;
    existing.stats.withYear = seriesList.filter((s) => s.year !== null).length;
    existing.stats.withoutYear = seriesList.filter((s) => s.year === null).length;
    existing.stats.byCategory = {
      heroi: seriesList.filter((s) => s.category === "heroi").length,
      equipe: seriesList.filter((s) => s.category === "equipe").length,
      saga: seriesList.filter((s) => s.category === "saga").length,
      especial: seriesList.filter((s) => s.category === "especial").length,
    };
    existing.stats.byEra = {
      ouro: seriesList.filter((s) => s.era === "ouro").length,
      prata: seriesList.filter((s) => s.era === "prata").length,
      bronze: seriesList.filter((s) => s.era === "bronze").length,
      moderna: seriesList.filter((s) => s.era === "moderna").length,
      "anos-2000": seriesList.filter((s) => s.era === "anos-2000").length,
      "anos-2010": seriesList.filter((s) => s.era === "anos-2010").length,
      atual: seriesList.filter((s) => s.era === "atual").length,
      "sem-data": seriesList.filter((s) => s.era === "sem-data").length,
    };
    fs.writeFileSync(outPath, JSON.stringify(existing));
    console.log("Re-enriquecimento concluído:");
    console.log(JSON.stringify(existing.stats, null, 2));
    return;
  }

  const startTime = Date.now();
  console.log("Iniciando varredura completa do Google Drive...");

  const visited = new Set();
  const queue = [{ id: ROOT_FOLDER_ID, path: [], depth: 0 }];
  const seriesList = [];
  let foldersScanned = 0;
  let totalFiles = 0;

  async function worker() {
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current || visited.has(current.id)) continue;
      visited.add(current.id);
      foldersScanned += 1;

      if (foldersScanned % 50 === 0) {
        console.log(
          `Progresso: ${foldersScanned} pastas varridas | ${seriesList.length} séries | ${totalFiles} HQs...`
        );
      }

      let children;
      try {
        children = await listFolderChildren(current.id);
      } catch (err) {
        console.warn(`Aviso: falha ao listar pasta ${current.path.join("/")}: ${err.message}`);
        continue;
      }

      const filesInFolder = [];

      for (const raw of children) {
        const isShortcut =
          raw.mimeType === "application/vnd.google-apps.shortcut" &&
          raw.shortcutDetails?.targetId;
        const effectiveId = isShortcut ? raw.shortcutDetails.targetId : raw.id;
        const effectiveMime = isShortcut
          ? raw.shortcutDetails.targetMimeType || raw.mimeType
          : raw.mimeType;
        const cleanName = (raw.name || "").trim();

        if (effectiveMime === "application/vnd.google-apps.folder") {
          if (!visited.has(effectiveId) && current.depth < 7) {
            queue.push({
              id: effectiveId,
              path: [...current.path, cleanName],
              depth: current.depth + 1,
            });
          }
        } else {
          const format = detectFormat(cleanName, effectiveMime);
          if (format) {
            filesInFolder.push({
              id: effectiveId,
              n: cleanName,
              f: format,
              s: raw.size ? Number(raw.size) : 0,
              t: raw.hasThumbnail ? 1 : 0,
            });
          }
        }
      }

      if (filesInFolder.length > 0) {
        filesInFolder.sort((a, b) =>
          a.n.localeCompare(b.n, "pt-BR", { numeric: true, sensitivity: "base" })
        );
        totalFiles += filesInFolder.length;

        const rootBucket = current.path[0] || "RAIZ";
        const groupName = current.path[1] || current.path[0] || "Geral";
        const subPath = current.path.slice(2);
        const seriesTitle =
          subPath.length > 0 ? subPath.join(" • ") : groupName;
        const category = classifyTopGroup(rootBucket, groupName);
        const year = extractYearFromPath(current.path, filesInFolder[0].n);
        const era = getEraForYear(year);

        seriesList.push({
          id: current.id,
          title: seriesTitle,
          group: groupName,
          bucket: rootBucket,
          category,
          year,
          era,
          path: current.path,
          count: filesInFolder.length,
          coverId: filesInFolder.find((x) => x.t)?.id || filesInFolder[0].id,
          files: filesInFolder,
        });
      }
    }
  }

  // Como a fila começa com 1 item (raiz), primeiro expandimos a raiz para popular os workers
  const rootChildren = await listFolderChildren(ROOT_FOLDER_ID);
  visited.add(ROOT_FOLDER_ID);
  foldersScanned = 1;
  queue.length = 0;

  for (const raw of rootChildren) {
    if (raw.mimeType === "application/vnd.google-apps.folder") {
      queue.push({ id: raw.id, path: [raw.name.trim()], depth: 1 });
    }
  }

  // Expandir nível 1 (MARVEL DRIVE + MARVEL INDIVIDUAL) para alimentar os 8 workers em paralelo
  const level1 = [...queue];
  queue.length = 0;
  for (const l1 of level1) {
    visited.add(l1.id);
    foldersScanned += 1;
    const kids = await listFolderChildren(l1.id);
    for (const raw of kids) {
      const isShortcut =
        raw.mimeType === "application/vnd.google-apps.shortcut" &&
        raw.shortcutDetails?.targetId;
      const effectiveId = isShortcut ? raw.shortcutDetails.targetId : raw.id;
      const effectiveMime = isShortcut
        ? raw.shortcutDetails.targetMimeType || raw.mimeType
        : raw.mimeType;
      if (effectiveMime === "application/vnd.google-apps.folder") {
        queue.push({
          id: effectiveId,
          path: [...l1.path, raw.name.trim()],
          depth: 2,
        });
      }
    }
  }

  console.log(`Nível 2 pronto: ${queue.length} grupos principais enfileirados.`);
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  // Ordenar séries por ano (com sem-data no final) e depois alfabeticamente
  seriesList.sort((a, b) => {
    if (a.year && b.year && a.year !== b.year) return a.year - b.year;
    if (a.year && !b.year) return -1;
    if (!a.year && b.year) return 1;
    return a.group.localeCompare(b.group, "pt-BR", { numeric: true }) ||
      a.title.localeCompare(b.title, "pt-BR", { numeric: true });
  });

  const stats = {
    generatedAt: new Date().toISOString(),
    rootFolderId: ROOT_FOLDER_ID,
    totalFoldersScanned: foldersScanned,
    totalSeries: seriesList.length,
    totalFiles,
    withYear: seriesList.filter((s) => s.year !== null).length,
    withoutYear: seriesList.filter((s) => s.year === null).length,
    byCategory: {
      heroi: seriesList.filter((s) => s.category === "heroi").length,
      equipe: seriesList.filter((s) => s.category === "equipe").length,
      saga: seriesList.filter((s) => s.category === "saga").length,
      especial: seriesList.filter((s) => s.category === "especial").length,
    },
    byEra: {
      ouro: seriesList.filter((s) => s.era === "ouro").length,
      prata: seriesList.filter((s) => s.era === "prata").length,
      bronze: seriesList.filter((s) => s.era === "bronze").length,
      moderna: seriesList.filter((s) => s.era === "moderna").length,
      "anos-2000": seriesList.filter((s) => s.era === "anos-2000").length,
      "anos-2010": seriesList.filter((s) => s.era === "anos-2010").length,
      atual: seriesList.filter((s) => s.era === "atual").length,
      "sem-data": seriesList.filter((s) => s.era === "sem-data").length,
    },
  };

  fs.writeFileSync(outPath, JSON.stringify({ stats, series: seriesList }));

  const sizeKb = Math.round(fs.statSync(outPath).size / 1024);
  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log("\n=== INDEXAÇÃO CONCLUÍDA ===");
  console.log(`Tempo: ${elapsed}s | Arquivo: public/catalog.json (${sizeKb} KB)`);
  console.log(JSON.stringify(stats, null, 2));
}

main().catch((err) => {
  console.error("Erro fatal na indexação:", err);
  process.exit(1);
});
