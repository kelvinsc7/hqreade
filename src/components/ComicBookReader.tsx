"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
  X,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PageFlip } from "page-flip";
import type { ComicFormat } from "@/lib/drive";
import {
  extractComicArchive,
  ExtractedComicPage,
  fetchWithProgress,
} from "@/lib/comicArchive";
import { saveReadingProgress } from "@/lib/storage";

export type ComicSource =
  | {
      type: "drive";
      id: string;
      title: string;
      format: ComicFormat;
      fileSize?: number;
      apiKey?: string;
      hasThumbnail?: boolean;
      folderId?: string;
    }
  | {
      type: "local";
      id: string;
      title: string;
      format: ComicFormat;
      fileUrl: string;
    };

interface ComicBookReaderProps {
  source: ComicSource;
  initialPage?: number;
  onClose: () => void;
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Falha ao decodificar imagem da página."));
    img.src = url;
  });
}

export function ComicBookReader({
  source,
  initialPage = 1,
  onClose,
}: ComicBookReaderProps) {
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(initialPage);
  const [loading, setLoading] = useState(true);
  const [loadStatus, setLoadStatus] = useState("Abrindo HQ...");
  const [loadProgress, setLoadProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHud, setShowHud] = useState(true);
  const [zoomMode, setZoomMode] = useState(false);
  const [zoomScale, setZoomScale] = useState(1.8);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pageRatio, setPageRatio] = useState(0.66); // Proporção padrão de HQ americana
  const [viewport, setViewport] = useState({ width: 0, height: 0 });

  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const archivePagesRef = useRef<ExtractedComicPage[]>([]);
  const bookContainerRef = useRef<HTMLDivElement | null>(null);
  const flipBookRef = useRef<PageFlip | null>(null);
  const pageCanvasesRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const renderedPagesRef = useRef<Set<number>>(new Set());
  const renderingPagesRef = useRef<Set<number>>(new Set());
  const zoomCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const readerRootRef = useRef<HTMLDivElement | null>(null);

  // Acompanhar tamanho da tela (retrato vs paisagem)
  useEffect(() => {
    const updateSize = () => {
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    };
    updateSize();
    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, []);

  // Carregar HQ (PDF via pdf.js ou CBR/CBZ via WASM UnRAR / JSZip)
  useEffect(() => {
    let cancelled = false;
    let activePdfTask: { destroy: () => Promise<void> } | null = null;
    const abortController = new AbortController();

    async function loadComic() {
      setLoading(true);
      setError(null);
      setLoadProgress(null);
      renderedPagesRef.current.clear();
      renderingPagesRef.current.clear();

      // Revogar URLs de arquivos CBR/CBZ anteriores
      for (const page of archivePagesRef.current) {
        URL.revokeObjectURL(page.url);
      }
      archivePagesRef.current = [];
      pdfDocRef.current = null;

      try {
        if (source.format === "pdf") {
          setLoadStatus("Abrindo PDF...");
          const pdfjsLib = await import("pdfjs-dist");
          pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

          let docParams: Parameters<typeof pdfjsLib.getDocument>[0];

          if (source.type === "drive") {
            const pdfUrl = `/api/drive/file/${encodeURIComponent(source.id)}`;
            const headers = source.apiKey
              ? { "x-drive-api-key": source.apiKey }
              : undefined;

            // Descobrir tamanho total do PDF para ativar Range Requests imediatos (sem baixar 100% antes)
            let pdfLength = source.fileSize;
            if (!pdfLength || pdfLength <= 0) {
              try {
                const headRes = await fetch(pdfUrl, {
                  method: "HEAD",
                  headers,
                  signal: abortController.signal,
                });
                const cl = Number(
                  headRes.headers.get("x-file-size") ||
                    headRes.headers.get("content-length") ||
                    0
                );
                if (cl > 0) pdfLength = cl;
              } catch {
                // Fallback sem length
              }
            }

            docParams = {
              url: pdfUrl,
              httpHeaders: headers,
              ...(pdfLength ? { length: pdfLength } : {}),
              rangeChunkSize: 65536 * 4,
              disableAutoFetch: true,
              disableStream: Boolean(pdfLength),
              disableRange: false,
            } as Parameters<typeof pdfjsLib.getDocument>[0];
          } else {
            docParams = {
              url: source.fileUrl,
            };
          }

          const loadingTask = pdfjsLib.getDocument(docParams);
          activePdfTask = loadingTask;

          loadingTask.onProgress = (progressData: {
            loaded: number;
            total: number;
          }) => {
            if (progressData.total > 0) {
              const pct = Math.min(
                100,
                Math.round((progressData.loaded / progressData.total) * 100)
              );
              setLoadProgress(pct);
            }
          };

          const pdf = await loadingTask.promise;
          if (cancelled) {
            await loadingTask.destroy();
            return;
          }

          pdfDocRef.current = pdf;

          const firstPage = await pdf.getPage(1);
          const vp = firstPage.getViewport({ scale: 1 });
          if (vp.width > 0 && vp.height > 0) {
            setPageRatio(vp.width / vp.height);
          }

          const safeInitial = Math.max(1, Math.min(initialPage, pdf.numPages));
          setNumPages(pdf.numPages);
          setCurrentPage(safeInitial);
          setLoading(false);
        } else {
          // CBR ou CBZ
          setLoadStatus(`Baixando ${source.format.toUpperCase()}...`);
          const targetUrl =
            source.type === "drive"
              ? `/api/drive/file/${encodeURIComponent(source.id)}`
              : source.fileUrl;
          const headers =
            source.type === "drive" && source.apiKey
              ? { "x-drive-api-key": source.apiKey }
              : undefined;

          const buffer = await fetchWithProgress(
            targetUrl,
            headers,
            (pct) => {
              if (!cancelled) setLoadProgress(pct);
            },
            abortController.signal
          );

          if (cancelled) return;

          setLoadStatus(`Extraindo páginas do ${source.format.toUpperCase()}...`);
          setLoadProgress(null);

          const pages = await extractComicArchive(buffer, source.format);
          if (cancelled) {
            for (const p of pages) URL.revokeObjectURL(p.url);
            return;
          }

          if (pages.length === 0) {
            throw new Error(
              "Nenhuma imagem de página foi encontrada dentro deste arquivo."
            );
          }

          archivePagesRef.current = pages;

          // Descobrir proporção real da capa (página 1)
          try {
            const firstImg = await loadImageElement(pages[0].url);
            if (firstImg.naturalWidth > 0 && firstImg.naturalHeight > 0) {
              setPageRatio(firstImg.naturalWidth / firstImg.naturalHeight);
            }
          } catch {
            // Mantém proporção padrão
          }

          const safeInitial = Math.max(1, Math.min(initialPage, pages.length));
          setNumPages(pages.length);
          setCurrentPage(safeInitial);
          setLoading(false);
        }
      } catch (err) {
        if (cancelled) return;
        console.error("Erro ao carregar HQ:", err);
        const detail =
          err instanceof Error && err.message ? ` (${err.message})` : "";
        setError(
          `Não foi possível abrir este arquivo ${source.format.toUpperCase()}.${detail}`
        );
        setLoading(false);
      }
    }

    loadComic();

    return () => {
      cancelled = true;
      abortController.abort();
      if (activePdfTask) {
        activePdfTask.destroy().catch(() => {});
      }
      pdfDocRef.current = null;
      for (const page of archivePagesRef.current) {
        URL.revokeObjectURL(page.url);
      }
      archivePagesRef.current = [];
    };
  }, [source, initialPage]);

  // Calcular dimensões ideais da página do livro para a tela atual
  const isDoublePage = viewport.width >= 900 && viewport.width > viewport.height;
  const maxBookHeight = Math.max(320, viewport.height - 24);
  const maxSingleWidth = isDoublePage
    ? Math.max(240, Math.floor((viewport.width - 48) / 2))
    : Math.max(240, viewport.width - 12);

  let pageHeight = maxBookHeight;
  let pageWidth = Math.floor(pageHeight * pageRatio);

  if (pageWidth > maxSingleWidth) {
    pageWidth = maxSingleWidth;
    pageHeight = Math.floor(pageWidth / pageRatio);
  }

  // Renderizar uma página específica (PDF ou imagem CBR/CBZ) no seu <canvas>
  const renderPageToCanvas = useCallback(
    async (pageNumber: number) => {
      const canvas = pageCanvasesRef.current.get(pageNumber);
      if (!canvas) return;
      if (
        renderedPagesRef.current.has(pageNumber) ||
        renderingPagesRef.current.has(pageNumber)
      ) {
        return;
      }

      renderingPagesRef.current.add(pageNumber);

      try {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        if (source.format === "pdf") {
          const pdf = pdfDocRef.current;
          if (!pdf) return;

          const page = await pdf.getPage(pageNumber);
          const baseVp = page.getViewport({ scale: 1 });
          const targetWidth = Math.max(pageWidth, 320) * dpr;
          const scale = targetWidth / baseVp.width;
          const scaledVp = page.getViewport({ scale });

          canvas.width = Math.floor(scaledVp.width);
          canvas.height = Math.floor(scaledVp.height);

          const ctx = canvas.getContext("2d", { alpha: false });
          if (!ctx) return;

          ctx.fillStyle = "#111111";
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          await page.render({
            canvas,
            canvasContext: ctx,
            viewport: scaledVp,
          }).promise;

          renderedPagesRef.current.add(pageNumber);
        } else {
          const archivePage = archivePagesRef.current[pageNumber - 1];
          if (!archivePage) return;

          const img = await loadImageElement(archivePage.url);
          const targetWidth = Math.min(
            img.naturalWidth,
            Math.max(pageWidth, 360) * dpr
          );
          const scale = targetWidth / img.naturalWidth;
          const targetHeight = Math.floor(img.naturalHeight * scale);

          canvas.width = Math.floor(targetWidth);
          canvas.height = targetHeight;

          const ctx = canvas.getContext("2d", { alpha: false });
          if (!ctx) return;

          ctx.fillStyle = "#111111";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

          renderedPagesRef.current.add(pageNumber);
        }
      } catch (err) {
        console.warn(`Erro ao renderizar página ${pageNumber}:`, err);
      } finally {
        renderingPagesRef.current.delete(pageNumber);
      }
    },
    [pageWidth, source.format]
  );

  // Renderizar janela de páginas próximas e liberar memória das distantes
  const renderWindowAround = useCallback(
    (centerPage: number) => {
      if (!numPages) return;
      const minRender = Math.max(1, centerPage - 2);
      const maxRender = Math.min(numPages, centerPage + 3);

      for (let p = minRender; p <= maxRender; p++) {
        renderPageToCanvas(p);
      }

      for (const renderedPage of Array.from(renderedPagesRef.current)) {
        if (Math.abs(renderedPage - centerPage) > 10) {
          const canvas = pageCanvasesRef.current.get(renderedPage);
          if (canvas) {
            canvas.width = 1;
            canvas.height = 1;
          }
          renderedPagesRef.current.delete(renderedPage);
        }
      }
    },
    [numPages, renderPageToCanvas]
  );

  // Inicializar StPageFlip (efeito realista de virar página de livro)
  useEffect(() => {
    if (
      loading ||
      error ||
      numPages === 0 ||
      !bookContainerRef.current ||
      viewport.width === 0 ||
      zoomMode
    ) {
      return;
    }

    let destroyed = false;
    let instance: PageFlip | null = null;

    async function initFlipBook() {
      const container = bookContainerRef.current;
      if (!container) return;

      const { PageFlip: PageFlipClass } = await import("page-flip");
      if (destroyed) return;

      container.innerHTML = "";
      pageCanvasesRef.current.clear();
      renderedPagesRef.current.clear();
      renderingPagesRef.current.clear();

      const fragment = document.createDocumentFragment();
      for (let i = 1; i <= numPages; i++) {
        const pageDiv = document.createElement("div");
        pageDiv.className = "hq-flip-page";
        pageDiv.dataset.density = i === 1 || i === numPages ? "hard" : "soft";

        const canvas = document.createElement("canvas");
        canvas.className = "hq-page-canvas";
        pageCanvasesRef.current.set(i, canvas);

        const badge = document.createElement("span");
        badge.className = "hq-page-placeholder";
        badge.textContent = `${i}`;

        pageDiv.appendChild(badge);
        pageDiv.appendChild(canvas);
        fragment.appendChild(pageDiv);
      }
      container.appendChild(fragment);

      const startIdx = Math.max(0, Math.min(currentPage - 1, numPages - 1));

      instance = new PageFlipClass(container, {
        width: pageWidth,
        height: pageHeight,
        size: "fixed",
        minWidth: 220,
        maxWidth: 1400,
        minHeight: 300,
        maxHeight: 2000,
        maxShadowOpacity: 0.55,
        showCover: isDoublePage,
        mobileScrollSupport: false,
        usePortrait: !isDoublePage,
        startPage: startIdx,
        drawShadow: true,
        flippingTime: 550,
        swipeDistance: 25,
        clickEventForward: false,
        showPageCorners: true,
      });

      instance.loadFromHTML(
        container.querySelectorAll(".hq-flip-page") as NodeListOf<HTMLElement>
      );

      instance.on("flip", (e: { data: number | string }) => {
        const nextPageNum = Number(e.data) + 1;
        setCurrentPage(nextPageNum);
      });

      flipBookRef.current = instance;
      renderWindowAround(startIdx + 1);
    }

    initFlipBook();

    return () => {
      destroyed = true;
      if (instance) {
        try {
          instance.destroy();
        } catch {
          // Ignore cleanup errors
        }
      }
      flipBookRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error, numPages, pageWidth, pageHeight, isDoublePage, zoomMode]);

  // Renderizar páginas vizinhas e salvar progresso
  useEffect(() => {
    if (!numPages || loading) return;

    if (!zoomMode) {
      renderWindowAround(currentPage);
    }

    saveReadingProgress({
      id: source.id,
      title: source.title,
      source: source.type,
      format: source.format,
      fileSize: source.type === "drive" ? source.fileSize : undefined,
      currentPage,
      totalPages: numPages,
      lastReadAt: Date.now(),
      hasThumbnail: source.type === "drive" ? source.hasThumbnail : false,
      folderId: source.type === "drive" ? source.folderId : undefined,
    });
  }, [currentPage, numPages, loading, zoomMode, renderWindowAround, source]);

  // Renderizar página em alta definição no Modo Zoom (PDF ou CBR/CBZ)
  useEffect(() => {
    if (!zoomMode || !zoomCanvasRef.current) return;
    let cancelled = false;

    async function renderZoomPage() {
      const canvas = zoomCanvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (source.format === "pdf") {
        const pdf = pdfDocRef.current;
        if (!pdf) return;

        const page = await pdf.getPage(currentPage);
        if (cancelled) return;

        const baseVp = page.getViewport({ scale: 1 });
        const fitScale = (window.innerWidth / baseVp.width) * zoomScale;
        const scaledVp = page.getViewport({ scale: fitScale * dpr });

        canvas.width = Math.floor(scaledVp.width);
        canvas.height = Math.floor(scaledVp.height);
        canvas.style.width = `${Math.floor(scaledVp.width / dpr)}px`;
        canvas.style.height = `${Math.floor(scaledVp.height / dpr)}px`;

        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) return;

        await page.render({
          canvas,
          canvasContext: ctx,
          viewport: scaledVp,
        }).promise;
      } else {
        const archivePage = archivePagesRef.current[currentPage - 1];
        if (!archivePage) return;

        const img = await loadImageElement(archivePage.url);
        if (cancelled) return;

        const cssWidth = Math.floor(window.innerWidth * zoomScale);
        const cssHeight = Math.floor(
          (img.naturalHeight / img.naturalWidth) * cssWidth
        );

        canvas.width = Math.min(img.naturalWidth, Math.floor(cssWidth * dpr));
        canvas.height = Math.floor(
          (img.naturalHeight / img.naturalWidth) * canvas.width
        );
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;

        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) return;

        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      }
    }

    renderZoomPage();
    return () => {
      cancelled = true;
    };
  }, [zoomMode, currentPage, zoomScale, source.format]);

  const goNext = useCallback(() => {
    if (zoomMode) {
      setCurrentPage((p) => Math.min(numPages, p + 1));
    } else {
      flipBookRef.current?.flipNext("bottom");
    }
  }, [zoomMode, numPages]);

  const goPrev = useCallback(() => {
    if (zoomMode) {
      setCurrentPage((p) => Math.max(1, p - 1));
    } else {
      flipBookRef.current?.flipPrev("bottom");
    }
  }, [zoomMode]);

  const jumpToPage = useCallback(
    (targetPage: number) => {
      const clamped = Math.max(1, Math.min(numPages, targetPage));
      setCurrentPage(clamped);
      if (!zoomMode && flipBookRef.current) {
        flipBookRef.current.turnToPage(clamped - 1);
      }
    },
    [numPages, zoomMode]
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key === "Escape") {
        if (zoomMode) {
          setZoomMode(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [goNext, goPrev, zoomMode, onClose]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && readerRootRef.current) {
        await readerRootRef.current.requestFullscreen();
        setIsFullscreen(true);
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // iOS Safari não suporta Fullscreen API
    }
  };

  return (
    <div
      ref={readerRootRef}
      className="fixed inset-0 z-50 flex flex-col bg-[#08080a] text-zinc-100 select-none overflow-hidden"
    >
      {/* Barra superior (HUD) */}
      <header
        className={`fixed top-0 left-0 right-0 z-30 flex items-center justify-between gap-2 px-3 py-3 bg-gradient-to-b from-black/90 via-black/70 to-transparent transition-all duration-200 ${
          showHud
            ? "opacity-100 translate-y-0"
            : "opacity-0 -translate-y-full pointer-events-none"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={onClose}
            className="flex items-center justify-center w-10 h-10 rounded-full bg-zinc-900/90 border border-zinc-700/70 text-zinc-100 active:scale-95 transition"
            aria-label="Voltar para biblioteca"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold truncate text-white">
              {source.title}
            </h1>
            {numPages > 0 && (
              <p className="text-[11px] text-zinc-400">
                Página {currentPage} de {numPages} •{" "}
                {source.format.toUpperCase()}
                {isDoublePage && !zoomMode ? " • Livro aberto" : ""}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setZoomMode((z) => !z)}
            className={`flex items-center gap-1.5 px-3 h-9 rounded-full text-xs font-medium border transition active:scale-95 ${
              zoomMode
                ? "bg-red-600 border-red-500 text-white"
                : "bg-zinc-900/90 border-zinc-700/70 text-zinc-200"
            }`}
            title={zoomMode ? "Voltar ao modo livro" : "Dar zoom nos balões"}
          >
            {zoomMode ? (
              <>
                <BookOpen className="w-4 h-4" />
                <span className="hidden sm:inline">Modo Livro</span>
              </>
            ) : (
              <>
                <ZoomIn className="w-4 h-4" />
                <span className="hidden sm:inline">Zoom</span>
              </>
            )}
          </button>

          <button
            onClick={toggleFullscreen}
            className="hidden sm:flex items-center justify-center w-9 h-9 rounded-full bg-zinc-900/90 border border-zinc-700/70 text-zinc-200 hover:bg-zinc-800 transition"
            aria-label="Tela cheia"
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Área central de leitura */}
      <main className="relative flex-1 flex items-center justify-center overflow-hidden">
        {loading && (
          <div className="flex flex-col items-center gap-3 px-6 text-center">
            <Loader2 className="w-10 h-10 text-red-500 animate-spin" />
            <p className="text-sm font-medium text-zinc-200">
              {loadStatus}
              {loadProgress !== null ? ` ${loadProgress}%` : ""}
            </p>
            <p className="text-xs text-zinc-500 max-w-xs">
              {source.format === "pdf"
                ? "Carregando páginas sob demanda para economizar dados e memória."
                : "Descompactando as páginas diretamente no seu navegador."}
            </p>
          </div>
        )}

        {error && (
          <div className="flex flex-col items-center gap-4 px-6 text-center max-w-md">
            <div className="w-12 h-12 rounded-full bg-red-500/15 border border-red-500/40 flex items-center justify-center text-red-400">
              <X className="w-6 h-6" />
            </div>
            <p className="text-sm text-zinc-200">{error}</p>
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-medium active:scale-95 transition"
            >
              Voltar à estante
            </button>
          </div>
        )}

        {/* Modo Livro 3D (PageFlip) */}
        {!loading && !error && !zoomMode && (
          <div
            className="relative w-full h-full flex items-center justify-center"
            onDoubleClick={() => setShowHud((h) => !h)}
          >
            <div ref={bookContainerRef} className="hq-book-stage" />

            {!showHud && (
              <button
                onClick={() => setShowHud(true)}
                className="fixed top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-full bg-black/55 backdrop-blur-sm border border-white/10 text-[11px] text-zinc-300"
              >
                {currentPage} / {numPages} • Controles
              </button>
            )}
          </div>
        )}

        {/* Modo Zoom (para ler balões pequenos no celular) */}
        {!loading && !error && zoomMode && (
          <div className="w-full h-full overflow-auto touch-pan-x touch-pan-y bg-black flex items-start justify-start p-2 pt-16 pb-24">
            <canvas
              ref={zoomCanvasRef}
              className="mx-auto shadow-2xl rounded-sm"
            />

            <div className="fixed right-3 bottom-24 z-30 flex flex-col gap-2">
              <button
                onClick={() =>
                  setZoomScale((s) => Math.min(3.2, +(s + 0.4).toFixed(1)))
                }
                className="w-10 h-10 rounded-full bg-zinc-900/90 border border-zinc-700 flex items-center justify-center text-white shadow-lg active:scale-95"
                aria-label="Aumentar zoom"
              >
                <ZoomIn className="w-5 h-5" />
              </button>
              <button
                onClick={() =>
                  setZoomScale((s) => Math.max(1.0, +(s - 0.4).toFixed(1)))
                }
                className="w-10 h-10 rounded-full bg-zinc-900/90 border border-zinc-700 flex items-center justify-center text-white shadow-lg active:scale-95"
                aria-label="Diminuir zoom"
              >
                <ZoomOut className="w-5 h-5" />
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Barra inferior (Navegação e Scrubber de páginas) */}
      {!loading && !error && numPages > 0 && (
        <footer
          className={`fixed bottom-0 left-0 right-0 z-30 px-3 pt-4 pb-5 bg-gradient-to-t from-black/95 via-black/80 to-transparent transition-all duration-200 ${
            showHud
              ? "opacity-100 translate-y-0"
              : "opacity-0 translate-y-full pointer-events-none"
          }`}
        >
          <div className="max-w-2xl mx-auto flex items-center gap-3">
            <button
              onClick={goPrev}
              disabled={currentPage <= 1}
              className="w-10 h-10 shrink-0 rounded-full bg-zinc-900/90 border border-zinc-700/70 flex items-center justify-center text-white disabled:opacity-35 active:scale-95 transition"
              aria-label="Página anterior"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>

            <div className="flex-1 flex flex-col gap-1">
              <input
                type="range"
                min={1}
                max={numPages}
                value={currentPage}
                onChange={(e) => jumpToPage(Number(e.target.value))}
                className="w-full accent-red-600 h-1.5 bg-zinc-700 rounded-lg cursor-pointer"
                aria-label="Ir para página"
              />
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>Arraste os cantos para virar</span>
                <button
                  onClick={() => setShowHud(false)}
                  className="text-zinc-300 underline underline-offset-2"
                >
                  Ocultar barra
                </button>
              </div>
            </div>

            <button
              onClick={goNext}
              disabled={currentPage >= numPages}
              className="w-10 h-10 shrink-0 rounded-full bg-zinc-900/90 border border-zinc-700/70 flex items-center justify-center text-white disabled:opacity-35 active:scale-95 transition"
              aria-label="Próxima página"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </footer>
      )}
    </div>
  );
}
