"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowDownUp,
  ArrowLeft,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Flame,
  Heart,
  Layers,
  Loader2,
  Search,
  Shield,
  Sparkles,
  Star,
  User,
  Users,
  X,
} from "lucide-react";
import {
  CatalogCategory,
  CatalogData,
  CatalogFile,
  CatalogSeries,
  ERA_MAP,
  EraId,
  ERAS,
  loadCatalog,
} from "@/lib/catalog";
import {
  cleanComicTitle,
  ComicRating,
  formatFileSize,
  NextComicRef,
} from "@/lib/drive";

export type CatalogViewMode = "heroes" | "teams" | "timeline" | "events";

interface CatalogBrowserProps {
  apiKey?: string;
  readIdSet: Set<string>;
  favoriteIdSet: Set<string>;
  ratingsMap: Map<string, ComicRating>;
  onToggleFavoriteFolder: (id: string, name: string) => void;
  onToggleFavoriteFile: (file: CatalogFile, series: CatalogSeries) => void;
  onToggleRead: (fileId: string, currentlyRead: boolean) => void;
  onOpenCatalogFile: (
    file: CatalogFile,
    series: CatalogSeries,
    nextComic: NextComicRef | null
  ) => void;
}

interface GroupSummary {
  name: string;
  category: CatalogCategory;
  seriesList: CatalogSeries[];
  totalFiles: number;
  earliestYear: number | null;
  latestYear: number | null;
  coverId: string;
  readCount: number;
}

export function CatalogBrowser({
  apiKey,
  readIdSet,
  favoriteIdSet,
  ratingsMap,
  onToggleFavoriteFolder,
  onToggleFavoriteFile,
  onToggleRead,
  onOpenCatalogFile,
}: CatalogBrowserProps) {
  const [catalog, setCatalog] = useState<CatalogData | null>(null);
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);

  const [mode, setMode] = useState<CatalogViewMode>("heroes");
  const [selectedGroupName, setSelectedGroupName] = useState<string | null>(
    null
  );
  const [selectedSeries, setSelectedSeries] = useState<CatalogSeries | null>(
    null
  );

  const [filterText, setFilterText] = useState("");
  const [selectedLetter, setSelectedLetter] = useState<string>("ALL");
  const [selectedEra, setSelectedEra] = useState<EraId | "ALL">("ALL");
  const [timelineCategory, setTimelineCategory] = useState<
    CatalogCategory | "ALL"
  >("ALL");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    loadCatalog(retryCount > 0).then((data) => {
      if (mounted) {
        setCatalog(data);
        setLoading(false);
      }
    });
    return () => {
      mounted = false;
    };
  }, [retryCount]);

  const getThumbUrl = (fileId: string) => {
    const params = apiKey ? `?apiKey=${encodeURIComponent(apiKey)}` : "";
    return `/api/drive/thumbnail/${encodeURIComponent(fileId)}${params}`;
  };

  // Agrupar séries por Herói ou Equipe
  const groupedByCategory = useMemo(() => {
    if (!catalog) return { heroi: [] as GroupSummary[], equipe: [] as GroupSummary[] };

    const buildGroups = (cat: CatalogCategory): GroupSummary[] => {
      const map = new Map<string, CatalogSeries[]>();
      for (const s of catalog.series) {
        if (s.category !== cat) continue;
        const list = map.get(s.group) || [];
        list.push(s);
        map.set(s.group, list);
      }

      const summaries: GroupSummary[] = [];
      for (const [name, list] of map.entries()) {
        const years = list
          .map((s) => s.year)
          .filter((y): y is number => y !== null);
        const totalFiles = list.reduce((acc, s) => acc + s.count, 0);
        const readCount = list.reduce(
          (acc, s) => acc + s.files.filter((f) => readIdSet.has(f.id)).length,
          0
        );
        summaries.push({
          name,
          category: cat,
          seriesList: list,
          totalFiles,
          earliestYear: years.length ? Math.min(...years) : null,
          latestYear: years.length ? Math.max(...years) : null,
          coverId: list[0]?.coverId || "",
          readCount,
        });
      }

      return summaries.sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR", {
          numeric: true,
          sensitivity: "base",
        })
      );
    };

    return {
      heroi: buildGroups("heroi"),
      equipe: buildGroups("equipe"),
    };
  }, [catalog, readIdSet]);

  const activeGroups = useMemo(() => {
    const base =
      mode === "heroes" ? groupedByCategory.heroi : groupedByCategory.equipe;
    const q = filterText.trim().toLowerCase();

    return base.filter((g) => {
      if (q && !g.name.toLowerCase().includes(q)) return false;
      if (selectedLetter !== "ALL") {
        const first = g.name
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .charAt(0)
          .toUpperCase();
        if (first !== selectedLetter) return false;
      }
      return true;
    });
  }, [groupedByCategory, mode, filterText, selectedLetter]);

  const availableLetters = useMemo(() => {
    const base =
      mode === "heroes" ? groupedByCategory.heroi : groupedByCategory.equipe;
    const set = new Set<string>();
    for (const g of base) {
      const ch = g.name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .charAt(0)
        .toUpperCase();
      if (/[A-Z]/.test(ch)) set.add(ch);
    }
    return Array.from(set).sort();
  }, [groupedByCategory, mode]);

  const selectedGroup = useMemo(() => {
    if (!selectedGroupName) return null;
    const all = [...groupedByCategory.heroi, ...groupedByCategory.equipe];
    return all.find((g) => g.name === selectedGroupName) || null;
  }, [selectedGroupName, groupedByCategory]);

  // Helper para agrupar qualquer lista de séries por Era dos Quadrinhos
  const groupSeriesByEra = (seriesList: CatalogSeries[]) => {
    const sorted = [...seriesList].sort((a, b) => {
      if (a.year && b.year && a.year !== b.year) {
        return sortOrder === "asc" ? a.year - b.year : b.year - a.year;
      }
      if (a.year && !b.year) return -1;
      if (!a.year && b.year) return 1;
      return a.title.localeCompare(b.title, "pt-BR", { numeric: true });
    });

    const orderedEras = sortOrder === "asc" ? ERAS : [...ERAS].reverse();
    return orderedEras
      .map((era) => ({
        era,
        items: sorted.filter((s) => s.era === era.id),
      }))
      .filter((bucket) => bucket.items.length > 0);
  };

  // Lista filtrada para Linha do Tempo e Sagas/Eventos
  const filteredSeriesList = useMemo(() => {
    if (!catalog) return [];
    const q = filterText.trim().toLowerCase();

    return catalog.series.filter((s) => {
      if (mode === "events" && s.category !== "saga") return false;
      if (
        mode === "timeline" &&
        timelineCategory !== "ALL" &&
        s.category !== timelineCategory
      ) {
        return false;
      }
      if (selectedEra !== "ALL" && s.era !== selectedEra) return false;
      if (q) {
        const hay = `${s.group} ${s.title} ${s.year || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalog, mode, timelineCategory, selectedEra, filterText]);

  const eraGroupedResults = useMemo(
    () => groupSeriesByEra(filteredSeriesList),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filteredSeriesList, sortOrder]
  );

  const selectedGroupByEra = useMemo(
    () => (selectedGroup ? groupSeriesByEra(selectedGroup.seriesList) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedGroup, sortOrder]
  );

  if (loading) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-3 text-zinc-400">
        <Loader2 className="w-8 h-8 text-red-500 animate-spin" />
        <p className="text-sm">Carregando catálogo completo de HQs...</p>
      </div>
    );
  }

  if (!catalog) {
    return (
      <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-6 text-center space-y-3">
        <p className="text-sm text-zinc-300">
          Não foi possível carregar o catálogo por eras agora (conexão instável).
        </p>
        <button
          type="button"
          onClick={() => setRetryCount((c) => c + 1)}
          className="inline-flex items-center gap-2 px-4 h-9 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold active:scale-95 transition"
        >
          <span>Tentar carregar novamente</span>
        </button>
      </div>
    );
  }

  // ==================== DETALHE DE UMA SÉRIE (EDIÇÕES) ====================
  if (selectedSeries) {
    const eraMeta = ERA_MAP[selectedSeries.era];
    const readInSeries = selectedSeries.files.filter((f) =>
      readIdSet.has(f.id)
    ).length;

    return (
      <div className="space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <button
              onClick={() => setSelectedSeries(null)}
              className="w-9 h-9 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-200 shrink-0 active:scale-95"
              aria-label="Voltar"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                <span className="text-[11px] font-semibold text-zinc-400">
                  {selectedSeries.group}
                </span>
                {selectedSeries.year && (
                  <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] font-bold text-zinc-200">
                    {selectedSeries.year}
                  </span>
                )}
                <span
                  className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${eraMeta.accent}`}
                >
                  {eraMeta.label}
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-extrabold text-white leading-tight">
                {selectedSeries.title}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                {selectedSeries.count} edições • {readInSeries} lidas
              </p>
            </div>
          </div>

          <button
            onClick={() =>
              onToggleFavoriteFolder(selectedSeries.id, `${selectedSeries.group} — ${selectedSeries.title}`)
            }
            className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 transition ${
              favoriteIdSet.has(selectedSeries.id)
                ? "bg-red-600/15 border-red-500/50 text-red-500"
                : "bg-zinc-900 border-zinc-800 text-zinc-400"
            }`}
            aria-label="Favoritar série"
          >
            <Heart
              className={`w-4 h-4 ${favoriteIdSet.has(selectedSeries.id) ? "fill-red-500" : ""}`}
            />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
          {selectedSeries.files.map((file, idx) => {
            const title = cleanComicTitle(file.n);
            const isRead = readIdSet.has(file.id);
            const isFav = favoriteIdSet.has(file.id);
            const rating = ratingsMap.get(file.id);
            const nextFile = selectedSeries.files[idx + 1];
            const nextRef: NextComicRef | null = nextFile
              ? {
                  id: nextFile.id,
                  title: cleanComicTitle(nextFile.n),
                  format: nextFile.f,
                  fileSize: nextFile.s || undefined,
                  hasThumbnail: Boolean(nextFile.t),
                  folderId: selectedSeries.id,
                  folderName: selectedSeries.title,
                }
              : null;

            return (
              <div key={file.id} className="group flex flex-col">
                <div
                  onClick={() => onOpenCatalogFile(file, selectedSeries, nextRef)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpenCatalogFile(file, selectedSeries, nextRef);
                    }
                  }}
                  className="relative aspect-[2/3] rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 group-hover:border-red-500/60 shadow-md cursor-pointer active:scale-[0.98] transition"
                >
                  {file.t ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={getThumbUrl(file.id)}
                      alt={title}
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center bg-gradient-to-br from-zinc-800 to-black">
                      <BookOpen className="w-7 h-7 text-red-500/80 mb-2" />
                      <span className="text-xs font-semibold text-zinc-300 line-clamp-3">
                        {title}
                      </span>
                    </div>
                  )}

                  <div className="absolute top-2 left-2 flex flex-col gap-1">
                    <span className="px-1.5 py-0.5 rounded bg-red-600/90 text-[10px] font-bold uppercase text-white w-fit">
                      {file.f.toUpperCase()}
                    </span>
                    {isRead && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-600/95 text-[10px] font-bold text-white w-fit">
                        <Check className="w-3 h-3" />
                        Lido
                      </span>
                    )}
                    {rating && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/95 text-[10px] font-extrabold text-zinc-950 w-fit shadow">
                        <Star className="w-2.5 h-2.5 fill-zinc-950" />
                        {rating.score}
                      </span>
                    )}
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavoriteFile(file, selectedSeries);
                    }}
                    className={`absolute top-2 right-2 w-7 h-7 rounded-full backdrop-blur-sm flex items-center justify-center ${
                      isFav
                        ? "bg-red-600 text-white"
                        : "bg-black/65 text-zinc-200"
                    }`}
                    aria-label="Favoritar edição"
                  >
                    <Heart className={`w-3.5 h-3.5 ${isFav ? "fill-white" : ""}`} />
                  </button>

                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/60 to-transparent p-2 pt-5 flex items-center justify-between text-[10px] text-zinc-300">
                    <span>{file.s ? formatFileSize(file.s) : ""}</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleRead(file.id, isRead);
                      }}
                      title={isRead ? "Desmarcar lido" : "Marcar como lido"}
                    >
                      <CheckCircle2
                        className={`w-3.5 h-3.5 ${isRead ? "text-emerald-400" : "opacity-60"}`}
                      />
                    </button>
                  </div>
                </div>

                <button
                  onClick={() => onOpenCatalogFile(file, selectedSeries, nextRef)}
                  className="mt-1.5 text-left text-xs font-medium text-zinc-200 group-hover:text-white line-clamp-2"
                >
                  {title}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ==================== DETALHE DE UM HERÓI OU EQUIPE (POR ERAS!) ====================
  if (selectedGroup) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setSelectedGroupName(null)}
              className="w-9 h-9 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-200 shrink-0 active:scale-95"
              aria-label="Voltar"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h2 className="text-lg font-extrabold text-white truncate">
                {selectedGroup.name}
              </h2>
              <p className="text-xs text-zinc-400">
                {selectedGroup.seriesList.length} fases •{" "}
                {selectedGroup.totalFiles} HQs
                {selectedGroup.earliestYear && selectedGroup.latestYear
                  ? ` • ${selectedGroup.earliestYear}–${selectedGroup.latestYear}`
                  : ""}
              </p>
            </div>
          </div>

          <button
            onClick={() =>
              setSortOrder((o) => (o === "asc" ? "desc" : "asc"))
            }
            className="flex items-center gap-1.5 px-3 h-8 rounded-full bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 shrink-0"
          >
            <ArrowDownUp className="w-3.5 h-3.5 text-red-400" />
            <span>{sortOrder === "asc" ? "Antigas → Novas" : "Novas → Antigas"}</span>
          </button>
        </div>

        {/* Fases agrupadas por Era dos Quadrinhos */}
        <div className="space-y-6">
          {selectedGroupByEra.map(({ era, items }) => (
            <section key={era.id} className="space-y-2.5">
              <div className="flex items-center gap-2">
                <span
                  className={`px-2.5 py-0.5 rounded-full border text-xs font-bold ${era.accent}`}
                >
                  {era.label}
                </span>
                <span className="text-xs text-zinc-500">
                  {era.years} • {items.length}{" "}
                  {items.length === 1 ? "fase" : "fases"}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                {items.map((series) => {
                  const readCount = series.files.filter((f) =>
                    readIdSet.has(f.id)
                  ).length;
                  return (
                    <button
                      key={series.id}
                      onClick={() => setSelectedSeries(series)}
                      className="flex items-center gap-3 p-2.5 rounded-xl bg-zinc-900/90 border border-zinc-800 hover:border-red-500/50 text-left active:scale-[0.99] transition"
                    >
                      <div className="w-12 h-16 rounded-lg overflow-hidden bg-zinc-800 shrink-0 border border-zinc-700/60">
                        {series.coverId ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={getThumbUrl(series.coverId)}
                            alt={series.title}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <BookOpen className="w-4 h-4 text-red-500/70" />
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5">
                          {series.year && (
                            <span className="px-1.5 py-0.2 rounded bg-zinc-800 text-[10px] font-bold text-red-400">
                              {series.year}
                            </span>
                          )}
                          <span className="text-[11px] text-zinc-500">
                            {series.count}{" "}
                            {series.count === 1 ? "HQ" : "HQs"}
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-zinc-100 line-clamp-2 leading-snug">
                          {series.title}
                        </p>
                        {readCount > 0 && (
                          <span className="text-[10px] text-emerald-400 font-medium block">
                            {readCount}/{series.count} lidas
                          </span>
                        )}
                      </div>

                      <ChevronRight className="w-4 h-4 text-zinc-600 shrink-0" />
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    );
  }

  // ==================== VISÃO PRINCIPAL DO CATÁLOGO ====================
  return (
    <div className="space-y-5">
      {/* Resumo do Acervo */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
        <span className="inline-flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-red-500" />
          <strong className="text-zinc-200">
            {catalog.stats.totalFiles.toLocaleString("pt-BR")}
          </strong>{" "}
          HQs organizadas em{" "}
          <strong className="text-zinc-200">{catalog.stats.totalSeries}</strong>{" "}
          séries ({Math.round((catalog.stats.withYear / catalog.stats.totalSeries) * 100)}% com ano/era)
        </span>
      </div>

      {/* Seletor de Organização: Heróis | Equipes | Linha do Tempo | Eventos */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {(
          [
            {
              id: "heroes" as const,
              label: "Por Heróis",
              sub: `${groupedByCategory.heroi.length} heróis`,
              icon: User,
            },
            {
              id: "teams" as const,
              label: "Por Equipes",
              sub: `${groupedByCategory.equipe.length} equipes`,
              icon: Users,
            },
            {
              id: "timeline" as const,
              label: "Linha do Tempo",
              sub: "Por Eras & Datas",
              icon: Calendar,
            },
            {
              id: "events" as const,
              label: "Sagas & Eventos",
              sub: `${catalog.stats.byCategory.saga} séries`,
              icon: Flame,
            },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = mode === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                setMode(item.id);
                setSelectedLetter("ALL");
                setSelectedEra("ALL");
                setFilterText("");
              }}
              className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition active:scale-[0.98] ${
                active
                  ? "bg-red-600/15 border-red-500/70 text-white shadow-sm"
                  : "bg-zinc-900/90 border-zinc-800 text-zinc-300 hover:border-zinc-700"
              }`}
            >
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                  active
                    ? "bg-red-600 text-white"
                    : "bg-zinc-800 text-zinc-400"
                }`}
              >
                <Icon className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-xs sm:text-sm font-bold block truncate">
                  {item.label}
                </span>
                <span className="text-[10px] text-zinc-400 block truncate">
                  {item.sub}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Campo de filtro rápido */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={
              mode === "heroes"
                ? "Filtrar herói (ex: Homem-Aranha, Wolverine, Thor)..."
                : mode === "teams"
                  ? "Filtrar equipe (ex: Vingadores, X-Men, Quarteto)..."
                  : "Filtrar por título, herói ou ano (ex: 1963, 2015)..."
            }
            className="w-full h-10 pl-10 pr-9 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-red-500/70"
          />
          {filterText && (
            <button
              onClick={() => setFilterText("")}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {(mode === "timeline" || mode === "events") && (
          <button
            onClick={() =>
              setSortOrder((o) => (o === "asc" ? "desc" : "asc"))
            }
            className="flex items-center gap-1.5 px-3 h-10 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 shrink-0"
            title="Inverter ordem cronológica"
          >
            <ArrowDownUp className="w-3.5 h-3.5 text-red-400" />
            <span className="hidden sm:inline">
              {sortOrder === "asc" ? "1951 → 2023" : "2023 → 1951"}
            </span>
          </button>
        )}
      </div>

      {/* ==================== MODO HERÓIS / EQUIPES ==================== */}
      {(mode === "heroes" || mode === "teams") && (
        <div className="space-y-4">
          {/* Índice rápido A–Z */}
          <div className="flex gap-1 overflow-x-auto pb-1 -mx-4 px-4">
            <button
              onClick={() => setSelectedLetter("ALL")}
              className={`shrink-0 px-2.5 h-7 rounded-lg text-xs font-bold transition ${
                selectedLetter === "ALL"
                  ? "bg-red-600 text-white"
                  : "bg-zinc-900 text-zinc-400 border border-zinc-800"
              }`}
            >
              Todos
            </button>
            {availableLetters.map((letter) => (
              <button
                key={letter}
                onClick={() => setSelectedLetter(letter)}
                className={`shrink-0 w-7 h-7 rounded-lg text-xs font-bold transition ${
                  selectedLetter === letter
                    ? "bg-red-600 text-white"
                    : "bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-white"
                }`}
              >
                {letter}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
            {activeGroups.map((group) => (
              <button
                key={group.name}
                onClick={() => setSelectedGroupName(group.name)}
                className="flex items-center gap-3 p-2.5 rounded-xl bg-zinc-900/90 border border-zinc-800 hover:border-red-500/50 text-left active:scale-[0.99] transition"
              >
                <div className="w-12 h-16 rounded-lg overflow-hidden bg-zinc-800 shrink-0 border border-zinc-700/60">
                  {group.coverId ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={getThumbUrl(group.coverId)}
                      alt={group.name}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Shield className="w-5 h-5 text-red-500/70" />
                    </div>
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-1">
                  <p className="text-sm font-bold text-white truncate">
                    {group.name}
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    {group.seriesList.length}{" "}
                    {group.seriesList.length === 1 ? "fase" : "fases"} •{" "}
                    {group.totalFiles} HQs
                  </p>
                  <div className="flex items-center gap-1.5">
                    {group.earliestYear && (
                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-300 font-medium">
                        {group.earliestYear === group.latestYear
                          ? group.earliestYear
                          : `${group.earliestYear}–${group.latestYear}`}
                      </span>
                    )}
                    {group.readCount > 0 && (
                      <span className="text-[10px] text-emerald-400 font-medium">
                        {group.readCount} lidas
                      </span>
                    )}
                  </div>
                </div>

                <ChevronRight className="w-4 h-4 text-zinc-600 shrink-0" />
              </button>
            ))}
          </div>

          {activeGroups.length === 0 && (
            <p className="py-12 text-center text-sm text-zinc-500">
              Nenhum resultado encontrado.
            </p>
          )}
        </div>
      )}

      {/* ==================== MODO LINHA DO TEMPO & SAGAS/EVENTOS ==================== */}
      {(mode === "timeline" || mode === "events") && (
        <div className="space-y-4">
          {/* Filtro por Era dos Quadrinhos */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-4 px-4">
            <button
              onClick={() => setSelectedEra("ALL")}
              className={`shrink-0 px-3 h-8 rounded-full text-xs font-semibold border transition ${
                selectedEra === "ALL"
                  ? "bg-red-600 border-red-500 text-white"
                  : "bg-zinc-900 border-zinc-800 text-zinc-400"
              }`}
            >
              Todas as Eras
            </button>
            {ERAS.map((era) => {
              const count = catalog.stats.byEra[era.id] || 0;
              if (count === 0) return null;
              const active = selectedEra === era.id;
              return (
                <button
                  key={era.id}
                  onClick={() => setSelectedEra(era.id)}
                  className={`shrink-0 px-3 h-8 rounded-full text-xs font-semibold border transition ${
                    active
                      ? era.accent
                      : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {era.shortLabel} ({era.years})
                </button>
              );
            })}
          </div>

          {/* Filtro extra de categoria na Linha do Tempo */}
          {mode === "timeline" && (
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["ALL", "Tudo"],
                  ["heroi", "Heróis"],
                  ["equipe", "Equipes"],
                  ["saga", "Sagas & Eventos"],
                  ["especial", "Especiais"],
                ] as const
              ).map(([cat, label]) => (
                <button
                  key={cat}
                  onClick={() => setTimelineCategory(cat)}
                  className={`px-2.5 h-7 rounded-lg text-[11px] font-semibold border transition ${
                    timelineCategory === cat
                      ? "bg-zinc-100 text-zinc-950 border-zinc-100"
                      : "bg-zinc-900 text-zinc-400 border-zinc-800"
                  }`}
                >
                  {label}
                </button>
              ))}
              <span className="ml-auto text-[11px] text-zinc-500 self-center">
                {filteredSeriesList.length} séries
              </span>
            </div>
          )}

          {/* Lista agrupada por Era */}
          <div className="space-y-7">
            {eraGroupedResults.map(({ era, items }) => (
              <section key={era.id} className="space-y-3">
                <div className="sticky top-16 z-10 py-2 bg-[#09090b]/95 backdrop-blur-sm flex items-center gap-2 border-b border-zinc-800/70">
                  <Clock className="w-4 h-4 text-red-500 shrink-0" />
                  <span
                    className={`px-2.5 py-0.5 rounded-full border text-xs font-bold ${era.accent}`}
                  >
                    {era.label}
                  </span>
                  <span className="text-xs text-zinc-500">
                    {era.years} • {items.length} séries
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                  {items.slice(0, 90).map((series) => (
                    <button
                      key={series.id}
                      onClick={() => setSelectedSeries(series)}
                      className="flex items-center gap-3 p-2.5 rounded-xl bg-zinc-900/90 border border-zinc-800 hover:border-red-500/50 text-left active:scale-[0.99] transition"
                    >
                      <div className="w-12 h-16 rounded-lg overflow-hidden bg-zinc-800 shrink-0 border border-zinc-700/60">
                        {series.coverId ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={getThumbUrl(series.coverId)}
                            alt={series.title}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <Layers className="w-4 h-4 text-red-500/70" />
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          {series.year && (
                            <span className="px-1.5 py-0.2 rounded bg-zinc-800 text-[10px] font-bold text-red-400">
                              {series.year}
                            </span>
                          )}
                          <span className="text-[10px] text-zinc-500 truncate">
                            {series.group}
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-zinc-100 line-clamp-2 leading-snug">
                          {series.title}
                        </p>
                        <span className="text-[11px] text-zinc-400 block">
                          {series.count} {series.count === 1 ? "HQ" : "HQs"}
                        </span>
                      </div>

                      <ChevronRight className="w-4 h-4 text-zinc-600 shrink-0" />
                    </button>
                  ))}
                </div>
                {items.length > 90 && (
                  <p className="text-xs text-zinc-500 text-center">
                    Mostrando 90 de {items.length} séries nesta era — use o
                    filtro acima para refinar.
                  </p>
                )}
              </section>
            ))}

            {eraGroupedResults.length === 0 && (
              <p className="py-12 text-center text-sm text-zinc-500">
                Nenhuma série encontrada nessa Era/filtro.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
