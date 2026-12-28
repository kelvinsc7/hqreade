"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookMarked,
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SkipForward,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import type { SagasResponse, SagaStatus } from "@/app/api/sagas/route";
import {
  CatalogData,
  loadCatalog,
  MatchedCatalogIssue,
  matchSagaIssueToCatalog,
} from "@/lib/catalog";
import type { ComicRating, NextComicRef } from "@/lib/drive";
import {
  clearSagaRatingOverrides,
  clearSagaStatusOverrides,
  CustomAiSaga,
  deleteCustomAiSaga,
  getCustomAiSagas,
  getSagaRatingOverrides,
  getSagaStatusOverrides,
  saveComicRating,
  saveCustomAiSaga,
  saveSagaRatingOverride,
  saveSagaStatusOverride,
} from "@/lib/storage";

interface SagasViewProps {
  sheetId: string;
  apiKey?: string;
  geminiApiKey?: string;
  ratingsMap: Map<string, ComicRating>;
  onRatingUpdated: () => void;
  onSearchInDrive: (query: string) => void;
  onOpenSagaIssue: (
    matched: MatchedCatalogIssue,
    displayTitle: string,
    nextInSaga: NextComicRef | null
  ) => void;
}

const STATUS_CYCLE: SagaStatus[] = ["Não Lido", "Lendo", "Lido", "Pulado"];

function extractSearchKeyword(seriesName: string): string {
  return seriesName
    .replace(/\(\d{4}\)/g, "")
    .replace(/\bv\d+\b/gi, "")
    .replace(/^Os\s+/i, "")
    .replace(/^As\s+/i, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function SagasView({
  sheetId,
  apiKey,
  geminiApiKey,
  ratingsMap,
  onRatingUpdated,
  onSearchInDrive,
  onOpenSagaIssue,
}: SagasViewProps) {
  const [data, setData] = useState<SagasResponse | null>(null);
  const [customSagas, setCustomSagas] = useState<CustomAiSaga[]>([]);
  const [activeSagaKey, setActiveSagaKey] = useState<string>("sheet");
  const [creatorOpen, setCreatorOpen] = useState(false);
  const [creatorQuery, setCreatorQuery] = useState("");
  const [creatorLoading, setCreatorLoading] = useState(false);
  const [creatorError, setCreatorError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, SagaStatus>>({});
  const [ratingOverrides, setRatingOverrides] = useState<Record<string, number>>(
    {}
  );
  const [editingRatingKey, setEditingRatingKey] = useState<string | null>(null);

  const [selectedAct, setSelectedAct] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "PENDING" | "READ">(
    "ALL"
  );
  const [showExtras, setShowExtras] = useState(false);

  const loadSagas = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers: HeadersInit = {};
      if (apiKey) headers["x-drive-api-key"] = apiKey;

      const [res, cat] = await Promise.all([
        fetch(`/api/sagas?fileId=${encodeURIComponent(sheetId)}`, { headers }),
        loadCatalog(),
      ]);

      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Erro ao carregar a planilha de Sagas.");
        setData(null);
        return;
      }
      setData(json as SagasResponse);
      setCatalog(cat);
      setOverrides(getSagaStatusOverrides(sheetId));
      setRatingOverrides(getSagaRatingOverrides(sheetId));
    } catch {
      setError("Erro de conexão ao buscar a planilha de Sagas.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [sheetId, apiKey]);

  useEffect(() => {
    setCustomSagas(getCustomAiSagas());
    loadSagas();
  }, [loadSagas]);

  const storageScopeId = activeSagaKey === "sheet" ? sheetId : activeSagaKey;

  useEffect(() => {
    setOverrides(getSagaStatusOverrides(storageScopeId));
    setRatingOverrides(getSagaRatingOverrides(storageScopeId));
    setSelectedAct("ALL");
    setStatusFilter("ALL");
    setShowExtras(false);
    setEditingRatingKey(null);
  }, [storageScopeId]);

  const activeData: SagasResponse | null = useMemo(() => {
    if (activeSagaKey === "sheet") return data;
    const found = customSagas.find((s) => s.id === activeSagaKey);
    if (!found) return data;
    return {
      fileId: found.id,
      title: found.title,
      subtitle: `${found.year ? `${found.year} • ` : ""}${found.description || "Ordem gerada com IA"}`,
      acts: found.acts,
      seriesList: Array.from(new Set(found.issues.map((i) => i.series))),
      issues: found.issues,
      extras: [],
    };
  }, [activeSagaKey, data, customSagas]);

  const handleCreateAiSaga = async (queryText?: string) => {
    if (creatorLoading) return;
    const q = (queryText ?? creatorQuery).trim();
    setCreatorLoading(true);
    setCreatorError(null);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (geminiApiKey) headers["x-gemini-api-key"] = geminiApiKey;

      const existingTitles = [
        data?.title || "Guerras Secretas (2015)",
        ...customSagas.map((s) => s.title),
      ];

      const res = await fetch("/api/ai/saga", {
        method: "POST",
        headers,
        body: JSON.stringify({ query: q, existingTitles }),
      });
      const json = await res.json();
      if (!res.ok || !json.saga) {
        setCreatorError(json.error || "Erro ao gerar saga com IA.");
        return;
      }

      const saved = saveCustomAiSaga(json.saga as CustomAiSaga);
      setCustomSagas(saved);
      setActiveSagaKey(json.saga.id);
      setCreatorOpen(false);
      setCreatorQuery("");
      onRatingUpdated();
    } catch {
      setCreatorError("Falha de conexão ao criar saga com IA.");
    } finally {
      setCreatorLoading(false);
    }
  };

  const handleDeleteCustomSaga = (sagaId: string) => {
    const updated = deleteCustomAiSaga(sagaId);
    setCustomSagas(updated);
    if (activeSagaKey === sagaId) {
      setActiveSagaKey("sheet");
    }
    onRatingUpdated();
  };

  const effectiveIssues = useMemo(() => {
    if (!activeData) return [];
    return activeData.issues.map((issue) => {
      const matched = matchSagaIssueToCatalog(issue.series, issue.issue, catalog);
      const localKey = `main-${issue.order}`;
      const matchedRating = matched ? ratingsMap.get(matched.file.id)?.score : undefined;
      const effectiveRating =
        ratingOverrides[localKey] !== undefined
          ? ratingOverrides[localKey]
          : matchedRating !== undefined
            ? matchedRating
            : issue.rating;
      return {
        ...issue,
        effectiveStatus: overrides[localKey] || issue.status,
        effectiveRating,
        matched,
      };
    });
  }, [activeData, overrides, ratingOverrides, catalog, ratingsMap]);

  const effectiveExtras = useMemo(() => {
    if (!activeData) return [];
    return activeData.extras.map((extra) => {
      const matched = matchSagaIssueToCatalog(extra.series, extra.issue, catalog);
      const matchedRating = matched ? ratingsMap.get(matched.file.id)?.score : undefined;
      const effectiveRating =
        ratingOverrides[extra.id] !== undefined
          ? ratingOverrides[extra.id]
          : matchedRating;
      return {
        ...extra,
        effectiveStatus: overrides[extra.id] || extra.status,
        effectiveRating,
        matched,
      };
    });
  }, [activeData, overrides, ratingOverrides, catalog, ratingsMap]);

  const stats = useMemo(() => {
    const mainOnly = effectiveIssues.filter((i) => i.type === "Principal");
    const readCount = mainOnly.filter((i) => i.effectiveStatus === "Lido").length;
    const matchedCount = effectiveIssues.filter((i) => Boolean(i.matched)).length;
    const total = mainOnly.length;
    const pct = total > 0 ? Math.round((readCount / total) * 1000) / 10 : 0;

    const nextUp =
      mainOnly.find((i) => i.effectiveStatus === "Lendo") ||
      mainOnly.find((i) => i.effectiveStatus === "Não Lido") ||
      null;

    const byAct = (activeData?.acts || []).map((act) => {
      const inAct = mainOnly.filter((i) => i.act === act);
      const actRead = inAct.filter((i) => i.effectiveStatus === "Lido").length;
      return {
        act,
        total: inAct.length,
        read: actRead,
        pct: inAct.length > 0 ? Math.round((actRead / inAct.length) * 100) : 0,
      };
    });

    return { total, readCount, matchedCount, pct, nextUp, byAct };
  }, [effectiveIssues, activeData]);

  const filteredIssues = useMemo(() => {
    return effectiveIssues.filter((item) => {
      if (selectedAct !== "ALL" && item.act !== selectedAct) return false;
      if (
        statusFilter === "PENDING" &&
        (item.effectiveStatus === "Lido" || item.effectiveStatus === "Pulado")
      ) {
        return false;
      }
      if (statusFilter === "READ" && item.effectiveStatus !== "Lido") {
        return false;
      }
      return true;
    });
  }, [effectiveIssues, selectedAct, statusFilter]);

  const cycleStatus = (key: string, current: SagaStatus) => {
    const idx = STATUS_CYCLE.indexOf(current);
    const next = STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length];
    const updated = saveSagaStatusOverride(storageScopeId, key, next);
    setOverrides(updated);
  };

  const handleSetSagaRating = (
    key: string,
    score: number,
    displayTitle: string,
    matched: MatchedCatalogIssue | null
  ) => {
    const updated = saveSagaRatingOverride(storageScopeId, key, score);
    setRatingOverrides(updated);
    if (matched) {
      saveComicRating({
        id: matched.file.id,
        title: displayTitle,
        score,
        ratedAt: Date.now(),
        format: matched.file.f,
        hasThumbnail: Boolean(matched.file.t),
        folderId: matched.series.id,
      });
      onRatingUpdated();
    }
    setEditingRatingKey(null);
  };

  // Encontrar próxima edição da saga que existe no Drive para auto-avançar no leitor!
  const findNextMatchedInSaga = (currentOrder: number): NextComicRef | null => {
    const nextItem = effectiveIssues.find(
      (i) => i.order > currentOrder && Boolean(i.matched)
    );
    if (!nextItem?.matched) return null;
    const { file, series } = nextItem.matched;
    return {
      id: file.id,
      title: `${nextItem.series} ${nextItem.issue}`,
      format: file.f,
      fileSize: file.s || undefined,
      hasThumbnail: Boolean(file.t),
      folderId: series.id,
      folderName: series.title,
    };
  };

  const renderStatusBadge = (status: SagaStatus) => {
    switch (status) {
      case "Lido":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
            <CheckCircle2 className="w-3 h-3" />
            Lido
          </span>
        );
      case "Lendo":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/30">
            <Clock className="w-3 h-3" />
            Lendo
          </span>
        );
      case "Pulado":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-zinc-700/40 text-zinc-400 border border-zinc-700">
            <SkipForward className="w-3 h-3" />
            Pulado
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-zinc-800 text-zinc-300 border border-zinc-700">
            <Circle className="w-3 h-3" />
            Não Lido
          </span>
        );
    }
  };

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3 text-zinc-400">
        <Loader2 className="w-8 h-8 text-red-500 animate-spin" />
        <p className="text-sm">Sincronizando guia de Sagas com o acervo...</p>
      </div>
    );
  }

  if (error || !activeData) {
    return (
      <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-6 max-w-xl mx-auto text-center space-y-3">
        <BookMarked className="w-8 h-8 text-red-500 mx-auto" />
        <p className="text-sm text-zinc-200">
          {error || "Não foi possível carregar a planilha de Sagas."}
        </p>
        <button
          onClick={loadSagas}
          className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold"
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Seletor de Sagas (Planilha + Sagas Criadas com IA) */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setActiveSagaKey("sheet")}
          className={`px-3.5 h-9 rounded-full text-xs font-semibold border shrink-0 transition ${
            activeSagaKey === "sheet"
              ? "bg-red-600 border-red-500 text-white shadow"
              : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700"
          }`}
        >
          {data?.title ? data.title.slice(0, 32) : "Guerras Secretas (Planilha)"}
        </button>

        {customSagas.map((saga) => (
          <button
            key={saga.id}
            type="button"
            onClick={() => setActiveSagaKey(saga.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full text-xs font-semibold border shrink-0 transition ${
              activeSagaKey === saga.id
                ? "bg-amber-500 border-amber-400 text-zinc-950 shadow"
                : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{saga.title}</span>
          </button>
        ))}

        <button
          type="button"
          onClick={() => setCreatorOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full text-xs font-bold bg-zinc-900 hover:bg-zinc-800 border border-dashed border-amber-500/60 text-amber-300 shrink-0 active:scale-95 transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Criar Saga com IA</span>
        </button>
      </div>

      {/* Criador de Sagas com IA */}
      {creatorOpen && (
        <section className="rounded-2xl bg-zinc-900/95 border border-amber-500/35 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-amber-400" />
                Montar Nova Saga com IA
              </h3>
              <p className="text-xs text-zinc-400">
                A IA cria a ordem cronológica em Atos e vincula automaticamente
                com as HQs do seu Drive!
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              "Guerra Civil",
              "Aniquilação",
              "Dinastia M",
              "Invasão Secreta",
              "Planeta Hulk",
              "Infinito",
              "Era de Ultron",
              "Vingadores vs X-Men",
            ].map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={creatorLoading}
                onClick={() => handleCreateAiSaga(preset)}
                className="px-2.5 py-1 rounded-full bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] font-medium text-zinc-200 transition active:scale-95 disabled:opacity-50"
              >
                {preset}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCreateAiSaga();
            }}
            className="flex flex-wrap sm:flex-nowrap items-center gap-2"
          >
            <input
              type="text"
              value={creatorQuery}
              onChange={(e) => setCreatorQuery(e.target.value)}
              placeholder="Digite qualquer saga (ex: Desafio Infinito, Reinado Sombrio)..."
              className="flex-1 min-w-[200px] h-10 px-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
            />
            <button
              type="submit"
              disabled={creatorLoading}
              className="flex items-center gap-1.5 px-4 h-10 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold shrink-0 disabled:opacity-50"
            >
              {creatorLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>
                {creatorLoading
                  ? "Montando saga..."
                  : creatorQuery.trim()
                    ? "Gerar Saga"
                    : "Surpreenda-me"}
              </span>
            </button>
          </form>

          {creatorError && (
            <p className="text-xs text-red-400">{creatorError}</p>
          )}
        </section>
      )}

      {/* Cabeçalho da Saga + Progresso Geral */}
      <section className="rounded-2xl bg-gradient-to-br from-zinc-900 via-zinc-900 to-red-950/35 border border-zinc-800 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-red-400">
                <Sparkles className="w-3.5 h-3.5" />
                {activeSagaKey === "sheet" ? "Ordem Cronológica" : "Saga Gerada por IA"}
              </span>
              {stats.matchedCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-400">
                  {stats.matchedCount}/{effectiveIssues.length} vinculadas ao Drive
                </span>
              )}
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold text-white leading-tight">
              {activeData.title}
            </h2>
            <p className="text-xs text-zinc-400">{activeData.subtitle}</p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {activeSagaKey === "sheet" ? (
              <>
                <a
                  href={`https://docs.google.com/spreadsheets/d/${sheetId}/edit`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-center w-9 h-9 rounded-lg bg-zinc-800/90 border border-zinc-700 text-zinc-300 hover:text-white transition"
                  title="Abrir planilha original"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
                <button
                  onClick={loadSagas}
                  className="flex items-center justify-center w-9 h-9 rounded-lg bg-zinc-800/90 border border-zinc-700 text-zinc-300 hover:text-white transition"
                  title="Recarregar planilha"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => handleDeleteCustomSaga(activeSagaKey)}
                className="flex items-center justify-center w-9 h-9 rounded-lg bg-zinc-800/90 border border-zinc-700 text-zinc-400 hover:text-red-400 transition"
                title="Excluir esta saga criada com IA"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Barra de progresso principal */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-300 font-medium">
              {stats.readCount} de {stats.total} edições principais lidas
            </span>
            <span className="font-bold text-red-400">{stats.pct}%</span>
          </div>
          <div className="w-full h-2.5 bg-zinc-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-red-600 to-red-400 rounded-full transition-all duration-300"
              style={{ width: `${stats.pct}%` }}
            />
          </div>
        </div>

        {/* Próxima edição na fila */}
        {stats.nextUp && (
          <div className="rounded-xl bg-black/45 border border-zinc-800/90 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 block">
                Próxima edição na fila (#{stats.nextUp.order})
              </span>
              <p className="text-sm font-bold text-white truncate">
                {stats.nextUp.series} {stats.nextUp.issue}
              </p>
              <p className="text-[11px] text-zinc-400 truncate">
                {stats.nextUp.act}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {stats.nextUp.matched ? (
                <button
                  onClick={() =>
                    onOpenSagaIssue(
                      stats.nextUp!.matched!,
                      `${stats.nextUp!.series} ${stats.nextUp!.issue}`,
                      findNextMatchedInSaga(stats.nextUp!.order)
                    )
                  }
                  className="flex items-center gap-1.5 px-4 h-9 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold active:scale-95 transition shadow-lg shadow-red-600/20"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Ler agora</span>
                </button>
              ) : (
                <button
                  onClick={() =>
                    onSearchInDrive(extractSearchKeyword(stats.nextUp!.series))
                  }
                  className="flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold active:scale-95 transition"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Buscar no Drive</span>
                </button>
              )}

              <button
                onClick={() =>
                  cycleStatus(
                    `main-${stats.nextUp!.order}`,
                    stats.nextUp!.effectiveStatus
                  )
                }
                className="px-3 h-9 rounded-xl bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 active:scale-95 transition"
              >
                Status
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Progresso por Ato */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
            Atos da Saga
          </h3>
          {(Object.keys(overrides).length > 0 ||
            Object.keys(ratingOverrides).length > 0) && (
            <button
              onClick={() => {
                clearSagaStatusOverrides(storageScopeId);
                clearSagaRatingOverrides(storageScopeId);
                setOverrides({});
                setRatingOverrides({});
              }}
              className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white"
            >
              <RotateCcw className="w-3 h-3" />
              {activeSagaKey === "sheet" ? "Restaurar da planilha" : "Zerar progresso"}
            </button>
          )}
        </div>

        <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4">
          <button
            onClick={() => {
              setSelectedAct("ALL");
              setShowExtras(false);
            }}
            className={`shrink-0 px-3 py-2 rounded-xl border text-left transition ${
              selectedAct === "ALL" && !showExtras
                ? "bg-red-600/15 border-red-500/60 text-white"
                : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <span className="text-xs font-semibold block">Todos os Atos</span>
            <span className="text-[10px] text-zinc-400">
              {stats.readCount}/{stats.total} lidas
            </span>
          </button>

          {stats.byAct.map((item) => (
            <button
              key={item.act}
              onClick={() => {
                setSelectedAct(item.act);
                setShowExtras(false);
              }}
              className={`shrink-0 px-3 py-2 rounded-xl border text-left transition max-w-[200px] ${
                selectedAct === item.act && !showExtras
                  ? "bg-red-600/15 border-red-500/60 text-white"
                  : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <span className="text-xs font-semibold block truncate">
                {item.act}
              </span>
              <span className="text-[10px] text-zinc-400">
                {item.read}/{item.total} ({item.pct}%)
              </span>
            </button>
          ))}

          {effectiveExtras.length > 0 && (
            <button
              onClick={() => setShowExtras(true)}
              className={`shrink-0 px-3 py-2 rounded-xl border text-left transition ${
                showExtras
                  ? "bg-red-600/15 border-red-500/60 text-white"
                  : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <span className="text-xs font-semibold block">
                Extras e Tie-ins
              </span>
              <span className="text-[10px] text-zinc-400">
                {effectiveExtras.length} edições
              </span>
            </button>
          )}
        </div>
      </section>

      {/* Filtro de Status */}
      {!showExtras && (
        <div className="flex items-center gap-2">
          {(
            [
              ["ALL", "Todas"],
              ["PENDING", "Faltam ler"],
              ["READ", "Já lidas"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              onClick={() => setStatusFilter(val)}
              className={`px-3 h-8 rounded-full text-xs font-medium border transition ${
                statusFilter === val
                  ? "bg-zinc-100 text-zinc-950 border-zinc-100"
                  : "bg-zinc-900 text-zinc-400 border-zinc-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Lista de Edições */}
      {!showExtras ? (
        <div className="space-y-2">
          {filteredIssues.map((item) => (
            <div
              key={item.order}
              className={`rounded-xl border p-3.5 flex items-start gap-3 transition ${
                item.effectiveStatus === "Lido"
                  ? "bg-zinc-900/45 border-zinc-800/60 opacity-85"
                  : "bg-zinc-900/90 border-zinc-800"
              }`}
            >
              <div className="w-8 h-8 rounded-lg bg-zinc-800 text-zinc-300 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                {item.order}
              </div>

              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-bold text-white">
                    {item.series}{" "}
                    <span className="text-red-400">{item.issue}</span>
                  </span>
                  {item.type === "Opcional" && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] bg-zinc-800 text-zinc-400">
                      Opcional
                    </span>
                  )}
                  <button
                    onClick={() =>
                      setEditingRatingKey((k) =>
                        k === `main-${item.order}` ? null : `main-${item.order}`
                      )
                    }
                    className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[11px] font-semibold transition ${
                      item.effectiveRating !== undefined
                        ? "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                        : "bg-zinc-800/80 text-zinc-400 hover:text-amber-300"
                    }`}
                    title="Avaliar edição (0 a 10)"
                  >
                    <Star
                      className={`w-3 h-3 ${item.effectiveRating !== undefined ? "fill-amber-400" : ""}`}
                    />
                    {item.effectiveRating !== undefined
                      ? `${item.effectiveRating}/10`
                      : "Nota"}
                  </button>
                </div>

                {editingRatingKey === `main-${item.order}` && (
                  <div className="pt-1.5 pb-1 grid grid-cols-11 gap-1 max-w-sm">
                    {Array.from({ length: 11 }, (_, n) => (
                      <button
                        key={n}
                        onClick={() =>
                          handleSetSagaRating(
                            `main-${item.order}`,
                            n,
                            `${item.series} ${item.issue}`,
                            item.matched
                          )
                        }
                        className={`h-7 rounded-md text-[11px] font-bold transition active:scale-90 ${
                          item.effectiveRating === n
                            ? "bg-amber-500 text-zinc-950"
                            : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                )}

                <p className="text-[11px] text-zinc-500">{item.act}</p>

                {item.notes && (
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    {item.notes}
                  </p>
                )}

                <div className="pt-1 flex flex-wrap items-center gap-2">
                  <button
                    onClick={() =>
                      cycleStatus(`main-${item.order}`, item.effectiveStatus)
                    }
                    className="active:scale-95 transition"
                  >
                    {renderStatusBadge(item.effectiveStatus)}
                  </button>

                  {item.matched ? (
                    <button
                      onClick={() =>
                        onOpenSagaIssue(
                          item.matched!,
                          `${item.series} ${item.issue}`,
                          findNextMatchedInSaga(item.order)
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-red-600 hover:bg-red-500 text-white transition active:scale-95"
                    >
                      <BookOpen className="w-3 h-3" />
                      Ler agora
                    </button>
                  ) : (
                    <button
                      onClick={() =>
                        onSearchInDrive(extractSearchKeyword(item.series))
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition"
                    >
                      <Search className="w-3 h-3 text-zinc-400" />
                      Buscar no Drive
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}

          {filteredIssues.length === 0 && (
            <p className="py-12 text-center text-sm text-zinc-500">
              Nenhuma edição encontrada com esses filtros.
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {effectiveExtras.map((extra) => (
            <div
              key={extra.id}
              className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-3.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-white">
                  {extra.series}{" "}
                  <span className="text-red-400">{extra.issue}</span>
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-400">
                  {extra.category}
                </span>
              </div>
              {extra.notes && (
                <p className="text-xs text-zinc-400">{extra.notes}</p>
              )}
              <div className="pt-1 flex flex-wrap items-center gap-2">
                <button
                  onClick={() => cycleStatus(extra.id, extra.effectiveStatus)}
                  className="active:scale-95 transition"
                >
                  {renderStatusBadge(extra.effectiveStatus)}
                </button>
                {extra.matched ? (
                  <button
                    onClick={() =>
                      onOpenSagaIssue(
                        extra.matched!,
                        `${extra.series} — ${extra.issue}`,
                        null
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-red-600 hover:bg-red-500 text-white transition"
                  >
                    <BookOpen className="w-3 h-3" />
                    Ler agora
                  </button>
                ) : (
                  <button
                    onClick={() =>
                      onSearchInDrive(extractSearchKeyword(extra.series))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition"
                  >
                    <Search className="w-3 h-3 text-red-400" />
                    Buscar no Drive
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
