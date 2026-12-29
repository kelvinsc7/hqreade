function getRedisConfig(): { url: string; token: string } | null {
  const url = (
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL ||
    ""
  ).trim();
  const token = (
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    ""
  ).trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ""), token };
}

export function buildAiComicCacheKey(comicId: string, lang: string): string {
  const safeId = comicId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  const safeLang = lang === "pt" ? "pt" : "orig";
  return `hqread:ai-cache:v5:${safeId}:${safeLang}`;
}

export async function getAllCachedAiPagesFromRedis(
  comicId: string,
  lang: string
): Promise<{
  cloudEnabled: boolean;
  pages: Record<string, { bubbles: unknown[]; panels: unknown[] }>;
}> {
  const cfg = getRedisConfig();
  if (!cfg) return { cloudEnabled: false, pages: {} };
  if (!comicId) return { cloudEnabled: true, pages: {} };

  try {
    const key = buildAiComicCacheKey(comicId, lang);
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(["HGETALL", key]),
      cache: "no-store",
    });

    if (!res.ok) return { cloudEnabled: true, pages: {} };

    const json = (await res.json()) as {
      result: string[] | Record<string, string> | null;
    };
    const pages: Record<string, { bubbles: unknown[]; panels: unknown[] }> = {};

    if (Array.isArray(json.result)) {
      for (let i = 0; i < json.result.length - 1; i += 2) {
        const pageStr = json.result[i];
        const rawVal = json.result[i + 1];
        try {
          pages[pageStr] = JSON.parse(rawVal);
        } catch {
          // Ignore malformed entry
        }
      }
    } else if (json.result && typeof json.result === "object") {
      for (const [pageStr, rawVal] of Object.entries(json.result)) {
        try {
          pages[pageStr] = JSON.parse(rawVal);
        } catch {
          // Ignore
        }
      }
    }

    return { cloudEnabled: true, pages };
  } catch {
    return { cloudEnabled: true, pages: {} };
  }
}

export async function getCachedAiPageFromRedis(
  comicId: string,
  lang: string,
  pageNumber: number
): Promise<{ bubbles: unknown[]; panels: unknown[] } | null> {
  const cfg = getRedisConfig();
  if (!cfg || !comicId || pageNumber < 1) return null;

  try {
    const key = buildAiComicCacheKey(comicId, lang);
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(["HGET", key, String(pageNumber)]),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { result: string | null };
    if (!json.result) return null;
    return JSON.parse(json.result) as { bubbles: unknown[]; panels: unknown[] };
  } catch {
    return null;
  }
}

export async function saveCachedAiPageToRedis(
  comicId: string,
  lang: string,
  pageNumber: number,
  data: { bubbles: unknown[]; panels: unknown[] }
): Promise<boolean> {
  const cfg = getRedisConfig();
  if (!cfg || !comicId || pageNumber < 1) return false;

  try {
    const key = buildAiComicCacheKey(comicId, lang);
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        "HSET",
        key,
        String(pageNumber),
        JSON.stringify(data),
      ]),
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}
