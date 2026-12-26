"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookMarked,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  SkipForward,
  Sparkles,
  Star,
} from "lucide-react";
import type { SagasResponse, SagaStatus } from "@/app/api/sagas/route";
import {
  clearSagaStatusOverrides,
  getSagaStatusOverrides,
  saveSagaStatusOverride,
} from "@/lib/storage";

interface SagasViewProps {
  sheetId: string;
  apiKey?: string;
  onSearchInDrive: (query: string) => void;
}

const STATUS_CYCLE: SagaStatus[] = ["Não Lido", "Lendo", "Lido", "Pulado"];

function extractSearchKeyword(seriesName: string): string {
  // Ex: "Os Vingadores v5 (2014)" -> "Vingadores"
  // Ex: "Novos Vingadores v3 (2013)" -> "Novos Vingadores"
  // Ex: "Guerras Secretas (2015)" -> "Guerras Secretas"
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
  onSearchInDrive,
}: SagasViewProps) {
  const [data, setData] = useState<SagasResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, SagaStatus>>({});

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

      const res = await fetch(
        `/api/sagas?fileId=${encodeURIComponent(sheetId)}`,
        { headers }
      );
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Erro ao carregar a planilha de Sagas.");
        setData(null);
        return;
      }
      setData(json as SagasResponse);
      setOverrides(getSagaStatusOverrides(sheetId));
    } catch {
      setError("Erro de conexão ao buscar a planilha de Sagas.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [sheetId, apiKey]);

  useEffect(() => {
    loadSagas();
  }, [loadSagas]);

  const effectiveIssues = useMemo(() => {
    if (!data) return [];
    return data.issues.map((issue) => ({
      ...issue,
      effectiveStatus: overrides[`main-${issue.order}`] || issue.status,
    }));
  }, [data, overrides]);

  const effectiveExtras = useMemo(() => {
    if (!data) return [];
    return data.extras.map((extra) => ({
      ...extra,
      effectiveStatus: overrides[extra.id] || extra.status,
    }));
  }, [data, overrides]);

  const stats = useMemo(() => {
    const mainOnly = effectiveIssues.filter((i) => i.type === "Principal");
    const readCount = mainOnly.filter((i) => i.effectiveStatus === "Lido").length;
    const readingCount = mainOnly.filter(
      (i) => i.effectiveStatus === "Lendo"
    ).length;
    const total = mainOnly.length;
    const pct = total > 0 ? Math.round((readCount / total) * 1000) / 10 : 0;

    const nextUp =
      mainOnly.find((i) => i.effectiveStatus === "Lendo") ||
      mainOnly.find((i) => i.effectiveStatus === "Não Lido") ||
      null;

    const byAct = (data?.acts || []).map((act) => {
      const inAct = mainOnly.filter((i) => i.act === act);
      const actRead = inAct.filter((i) => i.effectiveStatus === "Lido").length;
      return {
        act,
        total: inAct.length,
        read: actRead,
        pct: inAct.length > 0 ? Math.round((actRead / inAct.length) * 100) : 0,
      };
    });

    return { total, readCount, readingCount, pct, nextUp, byAct };
  }, [effectiveIssues, data]);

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
    const updated = saveSagaStatusOverride(sheetId, key, next);
    setOverrides(updated);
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
        <p className="text-sm">Sincronizando guia de Sagas...</p>
      </div>
    );
  }

  if (error || !data) {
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
    <div className="space-y-6">
      {/* Cabeçalho da Saga + Progresso Geral */}
      <section className="rounded-2xl bg-gradient-to-br from-zinc-900 via-zinc-900 to-red-950/35 border border-zinc-800 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-red-400">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Ordem Cronológica</span>
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold text-white leading-tight">
              {data.title}
            </h2>
            <p className="text-xs text-zinc-400">{data.subtitle}</p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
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
              <button
                onClick={() =>
                  onSearchInDrive(extractSearchKeyword(stats.nextUp!.series))
                }
                className="flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold active:scale-95 transition"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Buscar no Drive</span>
              </button>
              <button
                onClick={() =>
                  cycleStatus(
                    `main-${stats.nextUp!.order}`,
                    stats.nextUp!.effectiveStatus
                  )
                }
                className="px-3 h-9 rounded-xl bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 active:scale-95 transition"
              >
                Marcar status
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Progresso por Ato (funciona como filtro rápido) */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
            Atos da Saga
          </h3>
          {Object.keys(overrides).length > 0 && (
            <button
              onClick={() => {
                clearSagaStatusOverrides(sheetId);
                setOverrides({});
              }}
              className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white"
            >
              <RotateCcw className="w-3 h-3" />
              Restaurar da planilha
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
          <span className="ml-auto text-[11px] text-zinc-500">
            Toque no status para alternar
          </span>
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
                  ? "bg-zinc-900/45 border-zinc-800/60 opacity-80"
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
                  {item.rating !== undefined && (
                    <span className="inline-flex items-center gap-0.5 text-[11px] text-amber-400 font-medium">
                      <Star className="w-3 h-3 fill-amber-400" />
                      {item.rating}
                    </span>
                  )}
                </div>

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

                  <button
                    onClick={() =>
                      onSearchInDrive(extractSearchKeyword(item.series))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition"
                  >
                    <Search className="w-3 h-3 text-red-400" />
                    Abrir no Drive
                  </button>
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
              <div className="pt-1 flex items-center gap-2">
                <button
                  onClick={() => cycleStatus(extra.id, extra.effectiveStatus)}
                  className="active:scale-95 transition"
                >
                  {renderStatusBadge(extra.effectiveStatus)}
                </button>
                <button
                  onClick={() =>
                    onSearchInDrive(extractSearchKeyword(extra.series))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition"
                >
                  <Search className="w-3 h-3 text-red-400" />
                  Abrir no Drive
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
