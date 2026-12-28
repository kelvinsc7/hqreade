"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  BookOpen,
  Download,
  Loader2,
  Sparkles,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import {
  CatalogData,
  loadCatalog,
  MatchedCatalogIssue,
  matchSagaIssueToCatalog,
} from "@/lib/catalog";
import type { ComicRating, FavoriteItem, ReadingProgress } from "@/lib/drive";
import {
  CustomAiSaga,
  deleteComicSummary,
  exportAllUserDataJson,
  importAllUserDataJson,
  SavedComicSummary,
} from "@/lib/storage";

interface ProfileStatsViewProps {
  progressList: ReadingProgress[];
  readIds: string[];
  favorites: FavoriteItem[];
  ratings: ComicRating[];
  summaries: SavedComicSummary[];
  customSagas: CustomAiSaga[];
  geminiApiKey?: string;
  onDataChanged: () => void;
  onOpenMatchedComic: (
    matched: MatchedCatalogIssue,
    displayTitle: string
  ) => void;
  onSearchInDrive: (query: string) => void;
}

interface AiRecommendationItem {
  series: string;
  issue: string;
  reason: string;
  era: string;
  matched?: MatchedCatalogIssue | null;
}

export function ProfileStatsView({
  progressList,
  readIds,
  favorites,
  ratings,
  summaries,
  customSagas,
  geminiApiKey,
  onDataChanged,
  onOpenMatchedComic,
  onSearchInDrive,
}: ProfileStatsViewProps) {
  const [catalog, setCatalog] = useState<CatalogData | null>(null);
  const [recs, setRecs] = useState<AiRecommendationItem[]>([]);
  const [recsLoading, setRecsLoading] = useState(false);
  const [recsError, setRecsError] = useState<string | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    loadCatalog().then(setCatalog).catch(() => {});
  }, []);

  const stats = useMemo(() => {
    const totalRead = Math.max(
      readIds.length,
      progressList.filter((p) => p.completed).length
    );
    const totalPages = progressList.reduce(
      (acc, p) => acc + (p.completed ? p.totalPages : p.currentPage),
      0
    );
    const avgScore =
      ratings.length > 0
        ? (
            ratings.reduce((acc, r) => acc + r.score, 0) / ratings.length
          ).toFixed(1)
        : "—";

    // Top pastas/séries lidas
    const folderCounts = new Map<string, number>();
    for (const p of progressList) {
      const name = p.folderName || p.title.split("#")[0].trim();
      if (!name) continue;
      folderCounts.set(name, (folderCounts.get(name) || 0) + 1);
    }
    const topSeries = Array.from(folderCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    // Distribuição de notas (agrupadas)
    const buckets = [
      { label: "9–10", count: ratings.filter((r) => r.score >= 9).length },
      {
        label: "7–8",
        count: ratings.filter((r) => r.score >= 7 && r.score <= 8).length,
      },
      {
        label: "5–6",
        count: ratings.filter((r) => r.score >= 5 && r.score <= 6).length,
      },
      { label: "0–4", count: ratings.filter((r) => r.score <= 4).length },
    ];
    const maxBucket = Math.max(1, ...buckets.map((b) => b.count));

    return {
      totalRead,
      totalPages,
      avgScore,
      topSeries,
      buckets,
      maxBucket,
    };
  }, [progressList, readIds, ratings]);

  const handleGenerateRecommendations = async () => {
    if (recsLoading) return;
    setRecsLoading(true);
    setRecsError(null);
    try {
      const readTitles = progressList.slice(0, 20).map((p) => p.title);
      const topRated = [...ratings]
        .sort((a, b) => b.score - a.score)
        .slice(0, 10)
        .map((r) => ({ title: r.title, score: r.score }));

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (geminiApiKey) headers["x-gemini-api-key"] = geminiApiKey;

      const res = await fetch("/api/ai/summary", {
        method: "POST",
        headers,
        body: JSON.stringify({
          mode: "recommendations",
          readTitles,
          topRated,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRecsError(data.error || "Erro ao gerar recomendações.");
        return;
      }

      const list: AiRecommendationItem[] = (data.recommendations || []).map(
        (item: AiRecommendationItem) => ({
          ...item,
          matched: matchSagaIssueToCatalog(item.series, item.issue, catalog),
        })
      );
      setRecs(list);
    } catch {
      setRecsError("Falha de conexão ao consultar a IA.");
    } finally {
      setRecsLoading(false);
    }
  };

  const handleExportBackup = () => {
    const json = exportAllUserDataJson();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const today = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `hqread-backup-${today}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupMsg("Backup exportado! Você pode importar este arquivo no celular ou PC.");
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const res = importAllUserDataJson(text);
    if (res.ok) {
      setBackupMsg(`Backup restaurado com sucesso (${res.restoredKeys} blocos)!`);
      onDataChanged();
    } else {
      setBackupMsg(res.error || "Erro ao importar backup.");
    }
    e.target.value = "";
  };

  return (
    <div className="space-y-6">
      {/* 4 Cards de Estatísticas Pessoais */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-3.5">
          <span className="text-[11px] text-zinc-400">HQs lidas</span>
          <p className="text-2xl font-extrabold text-white mt-0.5">
            {stats.totalRead}
          </p>
        </div>
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-3.5">
          <span className="text-[11px] text-zinc-400">Páginas lidas</span>
          <p className="text-2xl font-extrabold text-red-400 mt-0.5">
            {stats.totalPages}
          </p>
        </div>
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-3.5">
          <span className="text-[11px] text-zinc-400">Nota média</span>
          <p className="text-2xl font-extrabold text-amber-400 mt-0.5 flex items-center gap-1">
            {stats.avgScore}
            <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
          </p>
        </div>
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-3.5">
          <span className="text-[11px] text-zinc-400">Favoritos / Sagas IA</span>
          <p className="text-2xl font-extrabold text-emerald-400 mt-0.5">
            {favorites.length} / {customSagas.length}
          </p>
        </div>
      </section>

      {/* Distribuição de Notas + Séries mais lidas */}
      {(ratings.length > 0 || stats.topSeries.length > 0) && (
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {ratings.length > 0 && (
            <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                <BarChart3 className="w-4 h-4 text-amber-400" />
                Suas Notas ({ratings.length})
              </h3>
              <div className="space-y-2">
                {stats.buckets.map((b) => (
                  <div key={b.label} className="flex items-center gap-2 text-xs">
                    <span className="w-10 text-zinc-400 font-medium">
                      {b.label}
                    </span>
                    <div className="flex-1 h-2.5 rounded-full bg-zinc-800 overflow-hidden">
                      <div
                        style={{
                          width: `${Math.round((b.count / stats.maxBucket) * 100)}%`,
                        }}
                        className="h-full bg-amber-500 rounded-full"
                      />
                    </div>
                    <span className="w-6 text-right text-zinc-300 font-semibold">
                      {b.count}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {stats.topSeries.length > 0 && (
            <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-red-500" />
                Séries que você mais lê
              </h3>
              <div className="space-y-1.5">
                {stats.topSeries.map(([name, count]) => (
                  <div
                    key={name}
                    className="flex items-center justify-between text-xs bg-zinc-950/70 rounded-xl px-3 py-2 border border-zinc-800/80"
                  >
                    <span className="text-zinc-200 font-medium truncate pr-2">
                      {name}
                    </span>
                    <span className="text-zinc-400 shrink-0 font-semibold">
                      {count} {count === 1 ? "HQ" : "HQs"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Recomendações Personalizadas com IA */}
      <section className="rounded-2xl bg-gradient-to-br from-zinc-900 via-zinc-900 to-amber-950/25 border border-amber-500/25 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-400" />
              O que ler agora? (Sugestões IA)
            </h3>
            <p className="text-xs text-zinc-400">
              Baseado no seu histórico e nas suas notas mais altas — já buscando
              no seu Drive.
            </p>
          </div>
          <button
            type="button"
            onClick={handleGenerateRecommendations}
            disabled={recsLoading}
            className="flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold shrink-0 active:scale-95 transition disabled:opacity-50"
          >
            {recsLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>{recsLoading ? "Pensando..." : "Sugerir HQs"}</span>
          </button>
        </div>

        {recsError && <p className="text-xs text-red-400">{recsError}</p>}

        {recs.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {recs.map((item, idx) => (
              <div
                key={idx}
                className="rounded-xl bg-zinc-950/85 border border-zinc-800 p-3 flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">
                      {item.series} #{item.issue}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 shrink-0">
                      {item.era}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1 leading-snug">
                    {item.reason}
                  </p>
                </div>

                {item.matched ? (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenMatchedComic(
                        item.matched!,
                        `${item.series} #${item.issue}`
                      )
                    }
                    className="w-full h-8 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Ler agora (no seu Drive)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onSearchInDrive(item.series)}
                    className="w-full h-8 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium transition"
                  >
                    Buscar no Drive
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Diário de Leitura (Resumos IA salvos) */}
      <section className="space-y-2.5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
          <Sparkles className="w-4 h-4 text-amber-400" />
          Diário de Leitura — Resumos Salvos ({summaries.length})
        </h3>

        {summaries.length === 0 ? (
          <div className="rounded-2xl bg-zinc-900/60 border border-zinc-800 p-5 text-center text-xs text-zinc-400">
            Quando você terminar uma HQ, clique em{" "}
            <strong className="text-amber-400">Resumo IA</strong> no banner de
            conclusão para guardar aqui o resumo do que aconteceu!
          </div>
        ) : (
          <div className="space-y-2.5">
            {summaries.map((s) => (
              <div
                key={s.id}
                className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-white">{s.title}</h4>
                    <span className="text-[10px] text-zinc-500">
                      Salvo em {new Date(s.createdAt).toLocaleDateString("pt-BR")}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      deleteComicSummary(s.id);
                      onDataChanged();
                    }}
                    className="text-zinc-500 hover:text-red-400 p-1"
                    title="Remover resumo"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <p className="text-xs text-zinc-200 leading-relaxed">
                  {s.synopsis}
                </p>

                {s.highlights.length > 0 && (
                  <ul className="text-[11px] text-zinc-300 list-disc pl-4 space-y-0.5">
                    {s.highlights.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                )}

                {s.characters.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {s.characters.map((c, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded-full bg-zinc-800 text-[10px] text-zinc-300"
                      >
                        {c}
                      </span>
                    ))}
                  </div>
                )}

                {s.hook && (
                  <p className="text-[11px] text-emerald-300 italic pt-0.5">
                    Gancho: {s.hook}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Backup JSON (sem banco de dados — transfira entre PC e Celular!) */}
      <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-300">
            Backup Local (PC ↔ Celular sem banco de dados)
          </h3>
          <p className="text-[11px] text-zinc-400 mt-0.5">
            Exporte seu progresso, notas, favoritos, resumos IA e sagas criadas
            em um arquivo `.json` e importe no outro aparelho.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportBackup}
            className="flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-white active:scale-95 transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar Backup (.json)</span>
          </button>

          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-white active:scale-95 transition"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Importar Backup (.json)</span>
          </button>

          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportBackup}
            className="hidden"
          />
        </div>

        {backupMsg && (
          <p className="text-xs text-emerald-400 font-medium">{backupMsg}</p>
        )}
      </section>
    </div>
  );
}
