"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  HelpCircle,
  Loader2,
  Pencil,
  Shield,
  Sparkles,
  Users,
  X,
  Zap,
} from "lucide-react";
import type { ScannedCharacter } from "@/app/api/ai/scan-characters/route";

export interface CharacterScanResult {
  isCastPage: boolean;
  characters: ScannedCharacter[];
}

interface CharacterScannerModalProps {
  pageDataUrl: string;
  comicTitle: string;
  pageNumber: number;
  geminiApiKey?: string;
  cachedScan: CharacterScanResult | null;
  onScanComplete: (result: CharacterScanResult) => void;
  onClose: () => void;
}

const ALIGNMENT_STYLE: Record<ScannedCharacter["alignment"], string> = {
  Herói: "bg-sky-500/20 text-sky-300 border-sky-500/40",
  Vilão: "bg-red-500/20 text-red-300 border-red-500/40",
  "Anti-herói": "bg-amber-500/20 text-amber-300 border-amber-500/40",
  Aliado: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
};

export function CharacterScannerModal({
  pageDataUrl,
  comicTitle,
  pageNumber,
  geminiApiKey,
  cachedScan,
  onScanComplete,
  onClose,
}: CharacterScannerModalProps) {
  const [tab, setTab] = useState<"xray" | "ask">("xray");
  const [scanning, setScanning] = useState(!cachedScan);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanData, setScanData] = useState<CharacterScanResult | null>(
    cachedScan
  );
  const [selectedIdx, setSelectedIdx] = useState<number | null>(
    cachedScan && cachedScan.characters.length > 0 ? 0 : null
  );

  // Correção de personagem mal reconhecido
  const [correctOpen, setCorrectOpen] = useState(false);
  const [correctInput, setCorrectInput] = useState("");
  const [correctLoading, setCorrectLoading] = useState(false);
  const [correctError, setCorrectError] = useState<string | null>(null);

  // Aba de pergunta livre
  const [askInput, setAskInput] = useState("");
  const [askLoading, setAskLoading] = useState(false);
  const [askAnswer, setAskAnswer] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  // Manter referência estável do callback para evitar que re-renders do leitor resetem o personagem selecionado
  const onScanCompleteRef = useRef(onScanComplete);
  useEffect(() => {
    onScanCompleteRef.current = onScanComplete;
  }, [onScanComplete]);

  useEffect(() => {
    if (cachedScan) {
      setScanData(cachedScan);
      setScanning(false);
      if (cachedScan.characters.length > 0) {
        setSelectedIdx((prev) =>
          prev !== null && prev < cachedScan.characters.length ? prev : 0
        );
      }
      return;
    }

    let cancelled = false;
    async function runScan() {
      setScanning(true);
      setScanError(null);
      try {
        const imageBase64 = pageDataUrl.split(",")[1] || "";
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (geminiApiKey) headers["x-gemini-api-key"] = geminiApiKey;

        const res = await fetch("/api/ai/scan-characters", {
          method: "POST",
          headers,
          body: JSON.stringify({
            imageBase64,
            mimeType: "image/jpeg",
            comicTitle,
            pageNumber,
          }),
        });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setScanError(data.error || "Erro ao escanear personagens.");
          return;
        }

        const result: CharacterScanResult = {
          isCastPage: Boolean(data.isCastPage),
          characters: Array.isArray(data.characters) ? data.characters : [],
        };
        setScanData(result);
        onScanCompleteRef.current(result);
        if (result.characters.length > 0) {
          setSelectedIdx((prev) =>
            prev !== null && prev < result.characters.length ? prev : 0
          );
        }
      } catch {
        if (!cancelled) {
          setScanError("Falha de conexão ao escanear personagens.");
        }
      } finally {
        if (!cancelled) setScanning(false);
      }
    }

    runScan();
    return () => {
      cancelled = true;
    };
  }, [cachedScan, pageDataUrl, comicTitle, pageNumber, geminiApiKey]);

  const handleAskCustom = async (qText: string) => {
    const q = qText.trim();
    if (!q || askLoading) return;
    setAskLoading(true);
    setAskError(null);
    setAskAnswer(null);
    try {
      const imageBase64 = pageDataUrl.split(",")[1] || "";
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (geminiApiKey) headers["x-gemini-api-key"] = geminiApiKey;

      const res = await fetch("/api/ai/ask-page", {
        method: "POST",
        headers,
        body: JSON.stringify({
          imageBase64,
          mimeType: "image/jpeg",
          comicTitle,
          pageNumber,
          question: q,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAskError(data.error || "Erro ao consultar IA.");
        return;
      }
      setAskAnswer(data.answer || "Sem resposta.");
    } catch {
      setAskError("Falha de conexão ao consultar IA.");
    } finally {
      setAskLoading(false);
    }
  };

  const handleCorrectCharacter = async (targetName: string) => {
    const cleaned = targetName.trim();
    if (!cleaned || correctLoading || selectedIdx === null || !scanData) return;

    setCorrectLoading(true);
    setCorrectError(null);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (geminiApiKey) headers["x-gemini-api-key"] = geminiApiKey;

      const res = await fetch("/api/ai/scan-characters", {
        method: "POST",
        headers,
        body: JSON.stringify({
          mode: "lookup",
          characterName: cleaned,
          comicTitle,
          pageNumber,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.character) {
        setCorrectError(data.error || "Não foi possível carregar a ficha técnica.");
        return;
      }

      const prevChar = scanData.characters[selectedIdx];
      const updatedChar: ScannedCharacter = {
        ...data.character,
        x: prevChar.x,
        y: prevChar.y,
        w: prevChar.w,
        h: prevChar.h,
      };
      const updatedCharacters = scanData.characters.map((c, idx) =>
        idx === selectedIdx ? updatedChar : c
      );
      const updatedScan: CharacterScanResult = {
        ...scanData,
        characters: updatedCharacters,
      };
      setScanData(updatedScan);
      onScanComplete(updatedScan);
      setCorrectOpen(false);
      setCorrectInput("");
    } catch {
      setCorrectError("Falha de conexão ao buscar ficha técnica.");
    } finally {
      setCorrectLoading(false);
    }
  };

  const selectedChar =
    scanData && selectedIdx !== null
      ? scanData.characters[selectedIdx] || null
      : null;

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[92dvh] rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Cabeçalho */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-zinc-800 bg-zinc-900/70 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-xs sm:text-sm font-bold text-white truncate">
              Raio-X de Personagens • Pág. {pageNumber}
            </span>
            {scanData?.isCastPage && (
              <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-[10px] font-bold text-amber-300 shrink-0">
                Página de Elenco
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="inline-flex p-0.5 rounded-full bg-zinc-800 border border-zinc-700 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setTab("xray")}
                className={`px-2.5 py-1 rounded-full transition ${
                  tab === "xray"
                    ? "bg-amber-500 text-zinc-950"
                    : "text-zinc-300 hover:text-white"
                }`}
              >
                Personagens
              </button>
              <button
                type="button"
                onClick={() => setTab("ask")}
                className={`px-2.5 py-1 rounded-full transition ${
                  tab === "ask"
                    ? "bg-amber-500 text-zinc-950"
                    : "text-zinc-300 hover:text-white"
                }`}
              >
                Perguntar
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-300 flex items-center justify-center"
              aria-label="Fechar Raio-X"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Corpo */}
        {tab === "xray" ? (
          <div className="flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-4 p-3.5 sm:p-4">
            {/* Coluna 1: Página escaneada com marcadores clicáveis em cima de cada personagem */}
            <div className="flex flex-col items-center gap-2">
              <div className="relative w-full max-w-[360px] rounded-xl overflow-hidden border border-zinc-800 bg-black shadow-lg">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={pageDataUrl}
                  alt={`Página ${pageNumber}`}
                  className="w-full h-auto block select-none"
                />

                {scanning && (
                  <div className="absolute inset-0 bg-black/55 backdrop-blur-[1px] flex flex-col items-center justify-center gap-2 text-amber-300">
                    <Loader2 className="w-7 h-7 animate-spin" />
                    <span className="text-xs font-semibold">
                      Escaneando personagens na página...
                    </span>
                  </div>
                )}

                {!scanning &&
                  scanData?.characters.map((char, idx) => {
                    const isActive = selectedIdx === idx;
                    return (
                      <button
                        key={`${char.name}-${idx}`}
                        type="button"
                        onClick={() => {
                          setSelectedIdx(idx);
                          setCorrectOpen(false);
                          setCorrectError(null);
                        }}
                        style={{
                          left: `${char.x * 100}%`,
                          top: `${char.y * 100}%`,
                          width: `${char.w * 100}%`,
                          height: `${char.h * 100}%`,
                        }}
                        className={`absolute rounded-lg border-2 transition flex items-end justify-center p-0.5 cursor-pointer ${
                          isActive
                            ? "border-amber-400 bg-amber-400/20 shadow-[0_0_16px_rgba(251,191,36,0.55)] z-20"
                            : "border-white/70 bg-black/15 hover:border-amber-300 hover:bg-amber-400/15 z-10"
                        }`}
                        title={`Ver ficha técnica de ${char.name}`}
                      >
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] sm:text-[10px] font-extrabold leading-none shadow truncate max-w-full ${
                            isActive
                              ? "bg-amber-400 text-zinc-950"
                              : "bg-black/85 text-white border border-white/20"
                          }`}
                        >
                          {char.name}
                        </span>
                      </button>
                    );
                  })}
              </div>

              <p className="text-[11px] text-zinc-400 text-center">
                Toque diretamente em qualquer personagem na imagem ou na lista
                para abrir a ficha técnica.
              </p>
            </div>

            {/* Coluna 2: Lista de personagens + Ficha Técnica */}
            <div className="flex flex-col gap-3 min-w-0">
              {scanError && (
                <div className="rounded-xl bg-red-950/40 border border-red-500/30 p-3 text-xs text-red-300">
                  {scanError}
                </div>
              )}

              {!scanning && scanData && scanData.characters.length === 0 && (
                <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-5 text-center text-xs text-zinc-400">
                  Nenhum personagem identificável encontrado nesta página. Use a
                  aba <strong className="text-amber-400">Perguntar</strong> para
                  tirar dúvidas sobre a cena!
                </div>
              )}

              {scanData && scanData.characters.length > 0 && (
                <>
                  {/* Chips clicáveis de todos os personagens encontrados */}
                  <div className="flex flex-wrap gap-1.5">
                    {scanData.characters.map((c, idx) => (
                      <button
                        key={`${c.name}-pill-${idx}`}
                        type="button"
                        onClick={() => {
                          setSelectedIdx(idx);
                          setCorrectOpen(false);
                          setCorrectError(null);
                        }}
                        className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition active:scale-95 ${
                          selectedIdx === idx
                            ? "bg-amber-500 border-amber-400 text-zinc-950 shadow"
                            : "bg-zinc-900 border-zinc-700 text-zinc-200 hover:border-zinc-500"
                        }`}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>

                  {/* Ficha Técnica Completa */}
                  {selectedChar && (
                    <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-base font-extrabold text-white leading-tight">
                            {selectedChar.name}
                          </h3>
                          <p className="text-xs text-zinc-400 mt-0.5">
                            {selectedChar.realName}
                            {selectedChar.originalName &&
                              selectedChar.originalName.toLowerCase() !==
                                selectedChar.name.toLowerCase() && (
                                <span className="text-zinc-500">
                                  {" "}
                                  • {selectedChar.originalName}
                                </span>
                              )}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                              ALIGNMENT_STYLE[selectedChar.alignment] ||
                              ALIGNMENT_STYLE.Herói
                            }`}
                          >
                            {selectedChar.alignment}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setCorrectOpen((v) => !v);
                              setCorrectError(null);
                            }}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border transition active:scale-95 ${
                              correctOpen
                                ? "bg-amber-500 border-amber-400 text-zinc-950"
                                : "bg-zinc-800 border-zinc-700 text-zinc-300 hover:text-white"
                            }`}
                            title="Não é este personagem? Clique para corrigir"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Corrigir</span>
                          </button>
                        </div>
                      </div>

                      {/* Caixa de Correção (outras opções possíveis + campo livre) */}
                      {correctOpen && (
                        <div className="rounded-xl bg-zinc-950 border border-amber-500/40 p-3 space-y-2.5">
                          <span className="text-[11px] font-bold text-amber-300 block">
                            Não é {selectedChar.name}? Escolha uma opção ou
                            digite o nome correto:
                          </span>

                          {selectedChar.alternatives &&
                            selectedChar.alternatives.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {selectedChar.alternatives.map((alt, i) => (
                                  <button
                                    key={i}
                                    type="button"
                                    disabled={correctLoading}
                                    onClick={() => handleCorrectCharacter(alt)}
                                    className="px-2.5 py-1 rounded-full bg-zinc-800 hover:bg-amber-500 hover:text-zinc-950 border border-zinc-700 text-[11px] font-semibold text-zinc-200 transition active:scale-95 disabled:opacity-50"
                                  >
                                    {alt}
                                  </button>
                                ))}
                              </div>
                            )}

                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleCorrectCharacter(correctInput);
                            }}
                            className="flex items-center gap-2"
                          >
                            <input
                              type="text"
                              value={correctInput}
                              onChange={(e) => setCorrectInput(e.target.value)}
                              placeholder="Digite o nome real do personagem..."
                              className="flex-1 h-8 px-2.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                            />
                            <button
                              type="submit"
                              disabled={correctLoading || !correctInput.trim()}
                              className="px-3 h-8 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold shrink-0 disabled:opacity-45"
                            >
                              {correctLoading ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                "Buscar"
                              )}
                            </button>
                          </form>

                          {correctError && (
                            <p className="text-[11px] text-red-400">
                              {correctError}
                            </p>
                          )}
                        </div>
                      )}

                      {selectedChar.roleInScene && (
                        <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-xs text-amber-200">
                          <strong>Nesta página:</strong>{" "}
                          {selectedChar.roleInScene}
                        </div>
                      )}

                      <p className="text-xs text-zinc-200 leading-relaxed">
                        {selectedChar.bio}
                      </p>

                      {selectedChar.teams.length > 0 && (
                        <div className="space-y-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                            <Users className="w-3 h-3" />
                            Equipes & Afiliações
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {selectedChar.teams.map((t, i) => (
                              <span
                                key={i}
                                className="px-2 py-0.5 rounded-md bg-zinc-800 border border-zinc-700 text-[11px] text-zinc-200"
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {selectedChar.powers.length > 0 && (
                        <div className="space-y-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                            <Zap className="w-3 h-3 text-amber-400" />
                            Poderes & Habilidades
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {selectedChar.powers.map((p, i) => (
                              <span
                                key={i}
                                className="px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300"
                              >
                                {p}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="pt-2 border-t border-zinc-800 flex items-center justify-between text-[11px] text-zinc-400">
                        <span className="flex items-center gap-1">
                          <BookOpen className="w-3.5 h-3.5 text-red-400" />
                          1ª aparição: {selectedChar.firstAppearance}
                        </span>
                        <span className="flex items-center gap-1 text-emerald-400">
                          <Shield className="w-3 h-3" />
                          Sem spoilers
                        </span>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="p-4 space-y-3 overflow-y-auto">
            <div className="flex flex-wrap gap-1.5">
              {[
                "Qual o contexto desta cena?",
                "Qual referência ou saga aparece aqui?",
                "Explique o que está acontecendo sem spoilers",
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={askLoading}
                  onClick={() => {
                    setAskInput(preset);
                    handleAskCustom(preset);
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 transition active:scale-95 disabled:opacity-50"
                >
                  {preset}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAskCustom(askInput);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={askInput}
                onChange={(e) => setAskInput(e.target.value)}
                placeholder="Pergunte sobre qualquer detalhe desta página..."
                className="flex-1 h-10 px-3 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                disabled={askLoading || !askInput.trim()}
                className="px-4 h-10 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold shrink-0 disabled:opacity-45"
              >
                {askLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <span className="flex items-center gap-1">
                    <HelpCircle className="w-3.5 h-3.5" />
                    Perguntar
                  </span>
                )}
              </button>
            </form>

            {askError && <p className="text-xs text-red-400">{askError}</p>}
            {askAnswer && (
              <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-3.5 text-xs text-zinc-200 leading-relaxed whitespace-pre-line">
                {askAnswer}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
