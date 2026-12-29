"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Focus,
  GripHorizontal,
  GripVertical,
  HelpCircle,
  Languages,
  LayoutGrid,
  ListOrdered,
  Loader2,
  Maximize2,
  MessageSquareText,
  Minimize2,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Settings,
  Sparkles,
  Star,
  Type,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PageFlip } from "page-flip";
import type { ComicFormat, NextComicRef } from "@/lib/drive";
import {
  extractComicArchive,
  ExtractedComicPage,
  fetchWithProgress,
} from "@/lib/comicArchive";
import {
  BubbleBox,
  BubbleShape,
  detectSpeechBubblesFromCanvas,
} from "@/lib/bubbleDetector";
import type { PanelBox } from "@/lib/panelDetector";
import {
  CharacterScannerModal,
  CharacterScanResult,
} from "@/components/CharacterScannerModal";
import { ComicBubblePopout } from "@/components/ComicBubblePopout";
import { getOfflineComic } from "@/lib/offlineCache";
import {
  getCachedAiPage,
  getCachedAiPageNumbers,
  getComicRatingById,
  getComicSummaryById,
  getSavedReaderMode,
  markComicCompletedAndQueueNext,
  ReaderMode,
  saveCachedAiPage,
  saveComicRating,
  saveComicSummary,
  SavedComicSummary,
  saveReaderMode,
  saveReadingProgress,
} from "@/lib/storage";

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
      folderName?: string;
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
  nextComic?: NextComicRef | null;
  geminiApiKey?: string;
  onOpenNext?: (next: NextComicRef) => void;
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

function getBubbleShapeClasses(bubble: BubbleBox): string {
  const shape: BubbleShape =
    bubble.shape ||
    (bubble.kind === "narration"
      ? "caption"
      : bubble.kind === "thought"
        ? "cloud"
        : bubble.kind === "shout"
          ? "burst"
          : "oval");

  switch (shape) {
    case "caption":
      return "rounded-sm bg-amber-100/95 text-zinc-950 border-2 border-zinc-950 font-semibold shadow-lg";
    case "cloud":
      return "rounded-[34px] bg-white/95 text-zinc-950 border-2 border-dashed border-zinc-800 italic font-medium shadow-lg";
    case "burst":
      return "rounded-2xl bg-white/95 text-zinc-950 border-[3px] border-red-600 font-black uppercase shadow-lg";
    case "rounded_rect":
      return "rounded-xl bg-white/95 text-zinc-950 border-2 border-zinc-950 font-bold uppercase shadow-lg";
    case "oval":
    default:
      return "rounded-[48%_48%_48%_48%/44%_44%_44%_44%] bg-white/95 text-zinc-950 border-2 border-zinc-950 font-bold uppercase shadow-lg";
  }
}

export function ComicBookReader({
  source,
  initialPage = 1,
  nextComic = null,
  geminiApiKey,
  onOpenNext,
  onClose,
}: ComicBookReaderProps) {
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(initialPage);
  const [loading, setLoading] = useState(true);
  const [loadStatus, setLoadStatus] = useState("Abrindo HQ...");
  const [loadProgress, setLoadProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHud, setShowHud] = useState(true);
  const [readerMode, setReaderMode] = useState<ReaderMode>("book");
  const [zoomMode, setZoomMode] = useState(false);
  const [zoomScale, setZoomScale] = useState(1.8);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isOfflinePlayback, setIsOfflinePlayback] = useState(false);
  const [pageRatio, setPageRatio] = useState(0.66);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [dismissedEndBanner, setDismissedEndBanner] = useState(false);
  const [ratingModalOpen, setRatingModalOpen] = useState(false);
  const [userScore, setUserScore] = useState<number | null>(null);
  const [userNote, setUserNote] = useState("");
  const [ratingSavedFeedback, setRatingSavedFeedback] = useState(false);

  // Scanner de Personagens ("Quem é?" — Raio-X + Elenco + Ficha Técnica) + Resumo IA
  const [askAiOpen, setAskAiOpen] = useState(false);
  const [scanPageDataUrl, setScanPageDataUrl] = useState<string | null>(null);
  const [comicSummary, setComicSummary] = useState<SavedComicSummary | null>(
    null
  );
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  // Estado dos Modos Quadros (Smart Panel) e Balões (Bubble Zoom Pop-Out)
  const [panels, setPanels] = useState<PanelBox[]>([
    { x: 0, y: 0, w: 1, h: 1, index: 0 },
  ]);
  const [panelIndex, setPanelIndex] = useState(0);
  const [bubbles, setBubbles] = useState<BubbleBox[]>([]);
  const [bubbleIndex, setBubbleIndex] = useState(0);
  const [bubbleFullPageView, setBubbleFullPageView] = useState(false);
  const [bubbleListOpen, setBubbleListOpen] = useState(false);
  const [modeSettingsOpen, setModeSettingsOpen] = useState(false);
  const [settingsPanelOffset, setSettingsPanelOffset] = useState({
    x: 0,
    y: 0,
  });
  const [orderPanelOffset, setOrderPanelOffset] = useState({ x: 0, y: 0 });
  const [reanalyzingPage, setReanalyzingPage] = useState(false);
  const [reanalyzeError, setReanalyzeError] = useState<string | null>(null);
  const [pendingReanalyzeConfirm, setPendingReanalyzeConfirm] = useState<{
    pageNumber: number;
    previous: { bubbles: BubbleBox[]; panels: PanelBox[] };
    candidate: { bubbles: BubbleBox[]; panels: PanelBox[] };
    prevFullPageView: boolean;
  } | null>(null);
  const [dragItemIndex, setDragItemIndex] = useState<number | null>(null);
  const [aiAnalyzing, setAiAnalyzing] = useState(false);
  const [aiPreloadProgress, setAiPreloadProgress] = useState<{
    done: number;
    total: number;
  }>({ done: 0, total: 0 });
  const [crispTextMode, setCrispTextMode] = useState(true);
  const [bubbleZoomFactor, setBubbleZoomFactor] = useState(1);
  const [popoutOffset, setPopoutOffset] = useState({ x: 0, y: 0 });
  const [panelBubbleOverlay, setPanelBubbleOverlay] = useState(false);
  const [panelTappedBubble, setPanelTappedBubble] = useState<BubbleBox | null>(
    null
  );
  const [bookBubblesByPage, setBookBubblesByPage] = useState<
    Record<number, BubbleBox[]>
  >({});
  const [bookTappedBubble, setBookTappedBubble] = useState<{
    bubble: BubbleBox;
    pageNumber: number;
    offsetX: number;
  } | null>(null);
  const [bookBubbleAiLoading, setBookBubbleAiLoading] = useState(false);
  const [translateToPt, setTranslateToPt] = useState(true);
  const [panelRendering, setPanelRendering] = useState(false);
  const [bubbleFocus, setBubbleFocus] = useState<{ x: number; y: number } | null>(
    null
  );

  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const archivePagesRef = useRef<ExtractedComicPage[]>([]);
  const offlineBlobUrlRef = useRef<string | null>(null);
  const bookContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const panelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const popoutCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const panelTappedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bookTappedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const aiRateLimitUntilRef = useRef(0);
  const popoutDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const settingsDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const orderDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const detectionCacheRef = useRef<
    Map<string, { bubbles: BubbleBox[]; panels: PanelBox[] }>
  >(new Map());
  const aiPageCacheRef = useRef<
    Map<string, { bubbles: BubbleBox[]; panels: PanelBox[] }>
  >(new Map());
  const characterScanCacheRef = useRef<Map<string, CharacterScanResult>>(
    new Map()
  );
  const inFlightAiRef = useRef<
    Map<string, Promise<{ bubbles: BubbleBox[]; panels: PanelBox[] } | null>>
  >(new Map());
  const aiAuthFailedRef = useRef(false);
  const currentPageRef = useRef(currentPage);
  const pendingLastStepRef = useRef(false);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(
    null
  );
  const lastTapRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const flipBookRef = useRef<PageFlip | null>(null);
  const pageCanvasesRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const scrollCanvasesRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const renderedPagesRef = useRef<Set<number>>(new Set());
  const renderingPagesRef = useRef<Set<number>>(new Set());
  const scrollRenderedRef = useRef<Set<number>>(new Set());
  const scrollRenderingRef = useRef<Set<number>>(new Set());
  const completedTriggeredRef = useRef(false);
  const zoomCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const readerRootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setReaderMode(getSavedReaderMode());
  }, []);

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

  // Carregar HQ (Offline cache -> PDF via pdf.js ou CBR/CBZ via WASM UnRAR / JSZip)
  useEffect(() => {
    let cancelled = false;
    let activePdfTask: { destroy: () => Promise<void> } | null = null;
    const abortController = new AbortController();
    completedTriggeredRef.current = false;
    setDismissedEndBanner(false);
    setRatingModalOpen(false);
    setZoomMode(false);
    setIsOfflinePlayback(false);

    const existingRating = getComicRatingById(source.id);
    setUserScore(existingRating ? existingRating.score : null);
    setUserNote(existingRating?.note || "");
    setRatingSavedFeedback(false);

    async function loadComic() {
      setLoading(true);
      setError(null);
      setLoadProgress(null);
      renderedPagesRef.current.clear();
      renderingPagesRef.current.clear();
      scrollRenderedRef.current.clear();
      scrollRenderingRef.current.clear();
      detectionCacheRef.current.clear();
      setPanels([{ x: 0, y: 0, w: 1, h: 1, index: 0 }]);
      setPanelIndex(0);
      setBubbles([]);
      setBubbleIndex(0);
      setBubbleFullPageView(false);
      setBubbleFocus(null);

      for (const page of archivePagesRef.current) {
        URL.revokeObjectURL(page.url);
      }
      archivePagesRef.current = [];
      if (offlineBlobUrlRef.current) {
        URL.revokeObjectURL(offlineBlobUrlRef.current);
        offlineBlobUrlRef.current = null;
      }
      pdfDocRef.current = null;

      try {
        // Verificar se existe cópia salva offline no IndexedDB
        let offlineRecord = null;
        if (source.type === "drive") {
          offlineRecord = await getOfflineComic(source.id);
        }

        if (cancelled) return;

        let localOverrideUrl: string | null = null;
        if (offlineRecord) {
          localOverrideUrl = URL.createObjectURL(offlineRecord.blob);
          offlineBlobUrlRef.current = localOverrideUrl;
          setIsOfflinePlayback(true);
        }

        if (source.format === "pdf") {
          setLoadStatus(
            localOverrideUrl ? "Abrindo PDF offline..." : "Abrindo PDF..."
          );
          const pdfjsLib = await import("pdfjs-dist");
          pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

          let docParams: Parameters<typeof pdfjsLib.getDocument>[0];

          if (localOverrideUrl) {
            docParams = { url: localOverrideUrl };
          } else if (source.type === "drive") {
            const pdfUrl = `/api/drive/file/${encodeURIComponent(source.id)}`;
            const headers = source.apiKey
              ? { "x-drive-api-key": source.apiKey }
              : undefined;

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
            docParams = { url: source.fileUrl };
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
          let buffer: ArrayBuffer;
          if (offlineRecord) {
            setLoadStatus(`Abrindo ${source.format.toUpperCase()} offline...`);
            buffer = await offlineRecord.blob.arrayBuffer();
          } else {
            setLoadStatus(`Baixando ${source.format.toUpperCase()}...`);
            const targetUrl =
              source.type === "drive"
                ? `/api/drive/file/${encodeURIComponent(source.id)}`
                : source.fileUrl;
            const headers =
              source.type === "drive" && source.apiKey
                ? { "x-drive-api-key": source.apiKey }
                : undefined;

            buffer = await fetchWithProgress(
              targetUrl,
              headers,
              (pct) => {
                if (!cancelled) setLoadProgress(pct);
              },
              abortController.signal
            );
          }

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
      if (offlineBlobUrlRef.current) {
        URL.revokeObjectURL(offlineBlobUrlRef.current);
        offlineBlobUrlRef.current = null;
      }
    };
  }, [source, initialPage]);

  // Calcular dimensões ideais da página do livro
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

  // Helper genérico para renderizar uma página em um canvas alvo
  const drawPageToTargetCanvas = useCallback(
    async (pageNumber: number, canvas: HTMLCanvasElement, targetCssWidth: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (source.format === "pdf") {
        const pdf = pdfDocRef.current;
        if (!pdf) return false;

        const page = await pdf.getPage(pageNumber);
        const baseVp = page.getViewport({ scale: 1 });
        const targetWidth = Math.max(targetCssWidth, 320) * dpr;
        const scale = targetWidth / baseVp.width;
        const scaledVp = page.getViewport({ scale });

        canvas.width = Math.floor(scaledVp.width);
        canvas.height = Math.floor(scaledVp.height);

        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) return false;

        ctx.fillStyle = "#111111";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvas,
          canvasContext: ctx,
          viewport: scaledVp,
        }).promise;
        return true;
      } else {
        const archivePage = archivePagesRef.current[pageNumber - 1];
        if (!archivePage) return false;

        const img = await loadImageElement(archivePage.url);
        const targetWidth = Math.min(
          img.naturalWidth,
          Math.max(targetCssWidth, 360) * dpr
        );
        const scale = targetWidth / img.naturalWidth;
        const targetHeight = Math.floor(img.naturalHeight * scale);

        canvas.width = Math.floor(targetWidth);
        canvas.height = targetHeight;

        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) return false;

        ctx.fillStyle = "#111111";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return true;
      }
    },
    [source.format]
  );

  // Renderização para o Modo Livro 3D
  const renderBookPage = useCallback(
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
        const ok = await drawPageToTargetCanvas(pageNumber, canvas, pageWidth);
        if (ok) renderedPagesRef.current.add(pageNumber);
      } catch (err) {
        console.warn(`Erro ao renderizar página ${pageNumber}:`, err);
      } finally {
        renderingPagesRef.current.delete(pageNumber);
      }
    },
    [drawPageToTargetCanvas, pageWidth]
  );

  const renderWindowAround = useCallback(
    (centerPage: number) => {
      if (!numPages) return;
      const minRender = Math.max(1, centerPage - 2);
      const maxRender = Math.min(numPages, centerPage + 3);

      for (let p = minRender; p <= maxRender; p++) {
        renderBookPage(p);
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
    [numPages, renderBookPage]
  );

  // Inicializar StPageFlip no Modo Livro 3D
  useEffect(() => {
    if (
      loading ||
      error ||
      numPages === 0 ||
      !bookContainerRef.current ||
      viewport.width === 0 ||
      zoomMode ||
      readerMode !== "book"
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
        flippingTime: 500,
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
          // Ignore cleanup
        }
      }
      flipBookRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error, numPages, pageWidth, pageHeight, isDoublePage, zoomMode, readerMode]);

  // Modo Contínuo (Scroll vertical com lazy loading via IntersectionObserver)
  useEffect(() => {
    if (
      loading ||
      error ||
      numPages === 0 ||
      zoomMode ||
      readerMode !== "scroll" ||
      !scrollContainerRef.current
    ) {
      return;
    }

    const container = scrollContainerRef.current;
    scrollRenderedRef.current.clear();
    scrollRenderingRef.current.clear();

    // Ir até a página atual ao entrar no modo scroll
    const initialEl = container.querySelector(
      `[data-scroll-page="${currentPage}"]`
    ) as HTMLElement | null;
    if (initialEl) {
      initialEl.scrollIntoView({ behavior: "instant", block: "start" });
    }

    const renderScrollPage = async (pageNum: number) => {
      const canvas = scrollCanvasesRef.current.get(pageNum);
      if (!canvas) return;
      if (
        scrollRenderedRef.current.has(pageNum) ||
        scrollRenderingRef.current.has(pageNum)
      ) {
        return;
      }
      scrollRenderingRef.current.add(pageNum);
      try {
        const targetCssW = Math.min(window.innerWidth, 860);
        const ok = await drawPageToTargetCanvas(pageNum, canvas, targetCssW);
        if (ok) scrollRenderedRef.current.add(pageNum);
      } finally {
        scrollRenderingRef.current.delete(pageNum);
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        let topVisiblePage: number | null = null;
        for (const entry of entries) {
          const p = Number(
            (entry.target as HTMLElement).dataset.scrollPage || 0
          );
          if (!p) continue;
          if (entry.isIntersecting) {
            renderScrollPage(p);
            if (p + 1 <= numPages) renderScrollPage(p + 1);
            if (entry.intersectionRatio >= 0.35) {
              if (topVisiblePage === null || p < topVisiblePage) {
                topVisiblePage = p;
              }
            }
          }
        }
        if (topVisiblePage !== null) {
          setCurrentPage(topVisiblePage);
        }
      },
      {
        root: container,
        rootMargin: "300px 0px 400px 0px",
        threshold: [0.05, 0.35, 0.6],
      }
    );

    const pageNodes = container.querySelectorAll("[data-scroll-page]");
    pageNodes.forEach((node) => observer.observe(node));

    return () => {
      observer.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error, numPages, zoomMode, readerMode, drawPageToTargetCanvas]);

  // Renderizar página em alta definição + detectar QUADROS e BALÕES em ordem de leitura
  const isGuidedMode = readerMode === "panel" || readerMode === "bubble";

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  // Helper centralizado de análise de quadros e balões via Gemini Vision (com cache persistente + deduplicação + timeout)
  const analyzePageWithAi = useCallback(
    async (
      pageNumber: number,
      translatePt: boolean,
      sourceCanvas?: HTMLCanvasElement | null
    ): Promise<{ bubbles: BubbleBox[]; panels: PanelBox[] } | null> => {
      if (pageNumber <= 1 || aiAuthFailedRef.current) return null;

      const aiKey = `${source.id}:${pageNumber}:${translatePt ? "pt" : "orig"}`;

      const memHit = aiPageCacheRef.current.get(aiKey);
      if (memHit) return memHit;

      const diskHit = getCachedAiPage(source.id, pageNumber, translatePt);
      if (diskHit) {
        const mapped = {
          bubbles: diskHit.bubbles.map((b, idx) => ({
            ...b,
            index: idx,
            panelIndex: 0,
            source: "ai" as const,
          })),
          panels: diskHit.panels.map((p, idx) => ({
            ...p,
            index: idx,
          })),
        };
        aiPageCacheRef.current.set(aiKey, mapped);
        return mapped;
      }

      const existingPromise = inFlightAiRef.current.get(aiKey);
      if (existingPromise) {
        return existingPromise;
      }

      const runPromise = (async (): Promise<{
        bubbles: BubbleBox[];
        panels: PanelBox[];
      } | null> => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 15000);

        try {
          let workCanvas = sourceCanvas || null;
          if (!workCanvas || workCanvas.width < 32 || workCanvas.height < 32) {
            workCanvas = document.createElement("canvas");
            const rendered = await drawPageToTargetCanvas(
              pageNumber,
              workCanvas,
              820
            );
            if (!rendered) return null;
          }

          // Gerar JPEG leve (~820px) para envio ultra-rápido à IA
          const aiScale = Math.min(1, 820 / Math.max(workCanvas.width, 1));
          const aiCanvas = document.createElement("canvas");
          aiCanvas.width = Math.max(64, Math.floor(workCanvas.width * aiScale));
          aiCanvas.height = Math.max(
            64,
            Math.floor(workCanvas.height * aiScale)
          );
          const aiCtx = aiCanvas.getContext("2d");
          aiCtx?.drawImage(
            workCanvas,
            0,
            0,
            aiCanvas.width,
            aiCanvas.height
          );

          const dataUrl = aiCanvas.toDataURL("image/jpeg", 0.78);
          const imageBase64 = dataUrl.split(",")[1] || "";
          if (imageBase64.length < 100) return null;

          const headers: Record<string, string> = {
            "Content-Type": "application/json",
          };
          if (geminiApiKey) {
            headers["x-gemini-api-key"] = geminiApiKey;
          }

          const aiRes = await fetch("/api/ai/bubbles", {
            method: "POST",
            headers,
            signal: controller.signal,
            body: JSON.stringify({
              imageBase64,
              mimeType: "image/jpeg",
              translateToPt: translatePt,
              comicId: source.id,
              pageNumber,
            }),
          });

          if (
            aiRes.status === 400 ||
            aiRes.status === 401 ||
            aiRes.status === 403
          ) {
            aiAuthFailedRef.current = true;
            return null;
          }

          if (aiRes.status === 429) {
            aiRateLimitUntilRef.current = Date.now() + 25000;
            return null;
          }

          if (!aiRes.ok) {
            return null;
          }

          const json = (await aiRes.json()) as {
            panels?: {
              x: number;
              y: number;
              w: number;
              h: number;
              index: number;
            }[];
            bubbles?: {
              x: number;
              y: number;
              w: number;
              h: number;
              text: string;
              kind?: "speech" | "thought" | "narration" | "shout";
              shape?: BubbleShape;
              bgColor?: string;
              textColor?: string;
              borderColor?: string;
              tailPoint?: { x: number; y: number };
              index: number;
            }[];
          };

          if (!Array.isArray(json.bubbles)) return null;

          const mappedBubbles: BubbleBox[] = json.bubbles.map((b, idx) => ({
            ...b,
            index: idx,
            panelIndex: 0,
            source: "ai" as const,
          }));

          const mappedPanels: PanelBox[] = Array.isArray(json.panels)
            ? json.panels.map((p, idx) => ({
                ...p,
                index: idx,
              }))
            : [];

          const result = {
            bubbles: mappedBubbles,
            panels: mappedPanels,
          };

          aiPageCacheRef.current.set(aiKey, result);
          saveCachedAiPage(source.id, pageNumber, translatePt, {
            bubbles: json.bubbles,
            panels: Array.isArray(json.panels) ? json.panels : [],
          });
          return result;
        } catch (err) {
          console.warn(
            `IA pág ${pageNumber} (fallback local):`,
            err instanceof Error ? err.message : err
          );
          return null;
        } finally {
          clearTimeout(timeoutId);
          inFlightAiRef.current.delete(aiKey);
        }
      })();

      inFlightAiRef.current.set(aiKey, runPromise);
      return runPromise;
    },
    [source.id, geminiApiKey, drawPageToTargetCanvas]
  );

  // Pré-análise automática de TODA a HQ em segundo plano assim que o arquivo abre!
  useEffect(() => {
    if (loading || error || numPages <= 1) return;

    aiAuthFailedRef.current = false;
    let cancelled = false;
    const totalAnalyzable = numPages - 1; // Páginas 2..numPages (pág 1 é capa)

    // Hidratar progresso inicial a partir do cache local + cache permanente da nuvem (Upstash Redis)!
    const alreadyCachedPages = new Set(
      getCachedAiPageNumbers(source.id, translateToPt).filter(
        (p) => p >= 2 && p <= numPages
      )
    );
    setAiPreloadProgress({
      done: alreadyCachedPages.size,
      total: totalAnalyzable,
    });

    async function hydrateCloudAndPreload() {
      // 1º: Buscar de uma só vez todas as páginas já analisadas na nuvem (~30ms, ZERO chamadas ao Gemini!)
      try {
        const lang = translateToPt ? "pt" : "orig";
        const cacheRes = await fetch(
          `/api/ai/cache?comicId=${encodeURIComponent(source.id)}&lang=${lang}`,
          { cache: "no-store" }
        );
        if (cacheRes.ok && !cancelled) {
          const cacheJson = (await cacheRes.json()) as {
            pages?: Record<
              string,
              {
                bubbles?: {
                  x: number;
                  y: number;
                  w: number;
                  h: number;
                  text: string;
                  kind?: "speech" | "thought" | "narration" | "shout";
                  shape?: BubbleShape;
                  bgColor?: string;
                  textColor?: string;
                  borderColor?: string;
                  tailPoint?: { x: number; y: number };
                  index: number;
                }[];
                panels?: {
                  x: number;
                  y: number;
                  w: number;
                  h: number;
                  index: number;
                }[];
              }
            >;
          };

          const cloudPages = cacheJson.pages || {};
          for (const [pageStr, entry] of Object.entries(cloudPages)) {
            const pNum = Number(pageStr);
            if (!Number.isFinite(pNum) || pNum < 2 || pNum > numPages) continue;
            if (!entry || !Array.isArray(entry.bubbles)) continue;

            const aiKey = `${source.id}:${pNum}:${lang}`;
            const mappedBubbles: BubbleBox[] = entry.bubbles.map((b, idx) => ({
              ...b,
              index: idx,
              panelIndex: 0,
              source: "ai" as const,
            }));
            const mappedPanels: PanelBox[] = Array.isArray(entry.panels)
              ? entry.panels.map((p, idx) => ({ ...p, index: idx }))
              : [];

            aiPageCacheRef.current.set(aiKey, {
              bubbles: mappedBubbles,
              panels: mappedPanels,
            });
            saveCachedAiPage(source.id, pNum, translateToPt, {
              bubbles: entry.bubbles,
              panels: Array.isArray(entry.panels) ? entry.panels : [],
            });
            alreadyCachedPages.add(pNum);
          }

          if (!cancelled) {
            setAiPreloadProgress({
              done: alreadyCachedPages.size,
              total: totalAnalyzable,
            });
          }
        }
      } catch {
        // Seguir normalmente com cache local se offline
      }

      if (cancelled || alreadyCachedPages.size >= totalAnalyzable) {
        return;
      }

      // 2º: Analisar apenas as páginas que ainda NÃO existem nem no cache local nem na nuvem!
      const startPage = Math.max(2, Math.min(currentPageRef.current, numPages));
      const queue: number[] = [];
      for (let p = startPage; p <= numPages; p++) {
        if (!alreadyCachedPages.has(p)) queue.push(p);
      }
      for (let p = 2; p < startPage; p++) {
        if (!alreadyCachedPages.has(p)) queue.push(p);
      }

      let cursor = 0;
      while (!cancelled && !aiAuthFailedRef.current) {
        const now = Date.now();
        if (aiRateLimitUntilRef.current > now) {
          await new Promise((r) =>
            setTimeout(r, Math.min(25000, aiRateLimitUntilRef.current - now))
          );
          if (cancelled) break;
        }

        const idx = cursor++;
        if (idx >= queue.length) break;
        const pageNum = queue[idx];

        const res = await analyzePageWithAi(pageNum, translateToPt);
        if (cancelled) break;

        if (res !== null) {
          alreadyCachedPages.add(pageNum);
          setAiPreloadProgress({
            done: alreadyCachedPages.size,
            total: totalAnalyzable,
          });
        }

        // Respeitar cota gratuita (~14 req/min) sem estourar 429
        await new Promise((r) => setTimeout(r, res !== null ? 4200 : 6000));
      }
    }

    const startTimer = setTimeout(() => {
      if (!cancelled) hydrateCloudAndPreload();
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(startTimer);
    };
  }, [
    loading,
    error,
    numPages,
    source.id,
    translateToPt,
    geminiApiKey,
    analyzePageWithAi,
  ]);

  useEffect(() => {
    if (
      loading ||
      error ||
      numPages === 0 ||
      zoomMode ||
      !isGuidedMode ||
      !panelCanvasRef.current
    ) {
      return;
    }

    let cancelled = false;
    setPanelRendering(true);
    setBubbleFocus(null);
    setBubbleListOpen(false);

    async function renderAndDetect() {
      const canvas = panelCanvasRef.current;
      if (!canvas) return;

      const highResTargetWidth = Math.min(
        Math.max(viewport.width * 2.5, 1300),
        1800
      );
      const ok = await drawPageToTargetCanvas(
        currentPage,
        canvas,
        highResTargetWidth
      );
      if (cancelled || !ok) return;

      const cacheKey = `${currentPage}:${translateToPt ? "pt" : "orig"}`;
      let cached = detectionCacheRef.current.get(cacheKey);

      if (!cached) {
        // Sempre detectar quadros localmente como fallback instantâneo (~10ms)
        const localRes = detectSpeechBubblesFromCanvas(canvas, {
          isCoverPage: currentPage === 1,
        });

        // Usar Gemini Vision IA tanto no Modo Balões quanto no Modo Quadros (ordenação inteligente + tradução!)
        if (currentPage > 1) {
          const aiKey = `${source.id}:${currentPage}:${translateToPt ? "pt" : "orig"}`;
          const alreadyReady =
            aiPageCacheRef.current.has(aiKey) ||
            getCachedAiPage(source.id, currentPage, translateToPt) !== null;

          setPanelRendering(false);
          if (!alreadyReady) {
            setAiAnalyzing(true);
          }

          try {
            const aiData = await analyzePageWithAi(
              currentPage,
              translateToPt,
              canvas
            );

            if (!cancelled && aiData) {
              cached = {
                panels:
                  aiData.panels.length > 0 ? aiData.panels : localRes.panels,
                bubbles: aiData.bubbles,
              };
            }
          } finally {
            if (!cancelled) setAiAnalyzing(false);
          }
        }

        if (!cached) {
          cached = {
            panels: localRes.panels,
            bubbles: localRes.bubbles.map((b) => ({
              ...b,
              source: "local" as const,
            })),
          };
        }

        detectionCacheRef.current.set(cacheKey, cached);
      }

      if (cancelled) return;

      setPanels(cached.panels);
      setBubbles(cached.bubbles);

      if (pendingLastStepRef.current) {
        setPanelIndex(Math.max(0, cached.panels.length - 1));
        setBubbleIndex(Math.max(0, cached.bubbles.length - 1));
        pendingLastStepRef.current = false;
      } else {
        setPanelIndex(0);
        setBubbleIndex(0);
      }
      setPanelRendering(false);
    }

    renderAndDetect();

    return () => {
      cancelled = true;
      setAiAnalyzing(false);
    };
  }, [
    loading,
    error,
    numPages,
    zoomMode,
    isGuidedMode,
    readerMode,
    translateToPt,
    geminiApiKey,
    source.id,
    currentPage,
    viewport.width,
    drawPageToTargetCanvas,
    analyzePageWithAi,
  ]);

  // Salvar progresso, renderizar janela e detectar conclusão da HQ (auto-próximo!)
  useEffect(() => {
    if (!numPages || loading) return;

    if (!zoomMode && readerMode === "book") {
      renderWindowAround(currentPage);
    }

    const isAtEnd = currentPage >= numPages;

    if (isAtEnd && !completedTriggeredRef.current && numPages >= 2) {
      completedTriggeredRef.current = true;
      markComicCompletedAndQueueNext(source.id, source.title, nextComic);
      return;
    }

    if (!isAtEnd) {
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
        folderName: source.type === "drive" ? source.folderName : undefined,
        completed: false,
      });
    }
  }, [
    currentPage,
    numPages,
    loading,
    zoomMode,
    readerMode,
    renderWindowAround,
    source,
    nextComic,
  ]);

  // Renderizar página em alta definição no Modo Zoom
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
    setBubbleFocus(null);
    if (readerMode === "panel" && !zoomMode) {
      if (bubbleFullPageView) {
        setBubbleFullPageView(false);
        return;
      }
      if (panelIndex < panels.length - 1) {
        setPanelIndex((i) => i + 1);
      } else if (currentPage < numPages) {
        pendingLastStepRef.current = false;
        setCurrentPage((p) => Math.min(numPages, p + 1));
      }
      return;
    }

    if (readerMode === "bubble" && !zoomMode) {
      if (bubbleFullPageView) {
        setBubbleFullPageView(false);
        return;
      }
      if (bubbles.length > 0 && bubbleIndex < bubbles.length - 1) {
        setBubbleIndex((i) => i + 1);
      } else if (currentPage < numPages) {
        pendingLastStepRef.current = false;
        setCurrentPage((p) => Math.min(numPages, p + 1));
      }
      return;
    }

    if (zoomMode || readerMode === "scroll") {
      const next = Math.min(numPages, currentPage + 1);
      setCurrentPage(next);
      if (readerMode === "scroll" && !zoomMode && scrollContainerRef.current) {
        const el = scrollContainerRef.current.querySelector(
          `[data-scroll-page="${next}"]`
        );
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    } else {
      flipBookRef.current?.flipNext("bottom");
    }
  }, [
    zoomMode,
    readerMode,
    numPages,
    currentPage,
    bubbleFullPageView,
    panelIndex,
    panels.length,
    bubbleIndex,
    bubbles.length,
  ]);

  const goPrev = useCallback(() => {
    setBubbleFocus(null);
    if (readerMode === "panel" && !zoomMode) {
      if (bubbleFullPageView) {
        setBubbleFullPageView(false);
        return;
      }
      if (panelIndex > 0) {
        setPanelIndex((i) => i - 1);
      } else if (currentPage > 1) {
        pendingLastStepRef.current = true;
        setCurrentPage((p) => Math.max(1, p - 1));
      }
      return;
    }

    if (readerMode === "bubble" && !zoomMode) {
      if (bubbleFullPageView) {
        setBubbleFullPageView(false);
        return;
      }
      if (bubbles.length > 0 && bubbleIndex > 0) {
        setBubbleIndex((i) => i - 1);
      } else if (currentPage > 1) {
        pendingLastStepRef.current = true;
        setCurrentPage((p) => Math.max(1, p - 1));
      }
      return;
    }

    if (zoomMode || readerMode === "scroll") {
      const prev = Math.max(1, currentPage - 1);
      setCurrentPage(prev);
      if (readerMode === "scroll" && !zoomMode && scrollContainerRef.current) {
        const el = scrollContainerRef.current.querySelector(
          `[data-scroll-page="${prev}"]`
        );
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    } else {
      flipBookRef.current?.flipPrev("bottom");
    }
  }, [
    zoomMode,
    readerMode,
    currentPage,
    bubbleFullPageView,
    panelIndex,
    bubbleIndex,
    bubbles.length,
  ]);

  const jumpToPage = useCallback(
    (targetPage: number) => {
      const clamped = Math.max(1, Math.min(numPages, targetPage));
      pendingLastStepRef.current = false;
      setBubbleFocus(null);
      setCurrentPage(clamped);
      if (!zoomMode && readerMode === "book" && flipBookRef.current) {
        flipBookRef.current.turnToPage(clamped - 1);
      } else if (!zoomMode && readerMode === "scroll" && scrollContainerRef.current) {
        const el = scrollContainerRef.current.querySelector(
          `[data-scroll-page="${clamped}"]`
        );
        el?.scrollIntoView({ behavior: "instant", block: "start" });
      }
    },
    [numPages, zoomMode, readerMode]
  );

  const selectReaderMode = (nextMode: ReaderMode) => {
    setReaderMode(nextMode);
    setZoomMode(false);
    setBubbleFocus(null);
    setBubbleFullPageView(false);
    saveReaderMode(nextMode);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTypingField =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (e.key === "Escape") {
        if (askAiOpen) {
          setAskAiOpen(false);
        } else if (ratingModalOpen) {
          setRatingModalOpen(false);
        } else if (modeSettingsOpen) {
          setModeSettingsOpen(false);
        } else if (bubbleListOpen) {
          setBubbleListOpen(false);
        } else if (bookTappedBubble) {
          setBookTappedBubble(null);
        } else if (panelTappedBubble) {
          setPanelTappedBubble(null);
        } else if (zoomMode) {
          setZoomMode(false);
        } else {
          onClose();
        }
        return;
      }

      // Nunca interceptar Espaço ou Setas enquanto o usuário digita ou com modal aberto
      if (isTypingField || askAiOpen || ratingModalOpen) {
        return;
      }

      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    goNext,
    goPrev,
    zoomMode,
    askAiOpen,
    ratingModalOpen,
    modeSettingsOpen,
    bubbleListOpen,
    bookTappedBubble,
    panelTappedBubble,
    onClose,
  ]);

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

  const handleRateComic = (score: number, noteOverride?: string) => {
    const noteToSave = noteOverride !== undefined ? noteOverride : userNote;
    setUserScore(score);
    saveComicRating({
      id: source.id,
      title: source.title,
      score,
      note: noteToSave,
      ratedAt: Date.now(),
      format: source.format,
      hasThumbnail: source.type === "drive" ? source.hasThumbnail : false,
      folderId: source.type === "drive" ? source.folderId : undefined,
    });
    setRatingSavedFeedback(true);
    setTimeout(() => setRatingSavedFeedback(false), 1800);
  };

  const isFinished =
    !loading &&
    !error &&
    numPages > 0 &&
    currentPage >= numPages &&
    (readerMode === "panel"
      ? panelIndex >= panels.length - 1
      : readerMode === "bubble"
        ? bubbles.length === 0 || bubbleIndex >= bubbles.length - 1
        : true);

  // Dimensões do palco para Modo Quadros e Modo Balões
  const panelStageSize = (() => {
    const availW = Math.max(240, viewport.width - 16);
    const availH = Math.max(
      280,
      viewport.height - (bubbleFullPageView ? 150 : 28)
    );
    let h = availH;
    let w = h * pageRatio;
    if (w > availW) {
      w = availW;
      h = w / pageRatio;
    }
    return { w: Math.floor(w), h: Math.floor(h) };
  })();

  const activePanel: PanelBox =
    panels[Math.min(panelIndex, Math.max(0, panels.length - 1))] || {
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      index: 0,
    };

  const activeBubble: BubbleBox | null =
    bubbles.length > 0
      ? bubbles[Math.min(bubbleIndex, bubbles.length - 1)]
      : null;

  // Modo Quadros: limpar balão ampliado ao trocar de quadro, página ou modo
  useEffect(() => {
    setPanelTappedBubble(null);
  }, [currentPage, panelIndex, readerMode, bubbleFullPageView]);

  // Carregar resumo salvo da HQ (se já existir no Diário de Leitura)
  useEffect(() => {
    setComicSummary(getComicSummaryById(source.id) || null);
    setSummaryError(null);
  }, [source.id]);

  // Abrir Scanner de Personagens ("Quem é?" — Raio-X visual + Página de Elenco + Ficha Técnica)
  const handleOpenCharacterScanner = useCallback(async () => {
    setRatingModalOpen(false);
    if (askAiOpen) {
      setAskAiOpen(false);
      return;
    }
    try {
      const offCanvas = document.createElement("canvas");
      const rendered = await drawPageToTargetCanvas(currentPage, offCanvas, 780);
      if (rendered) {
        setScanPageDataUrl(offCanvas.toDataURL("image/jpeg", 0.8));
        setAskAiOpen(true);
      }
    } catch {
      // Ignore
    }
  }, [askAiOpen, currentPage, drawPageToTargetCanvas]);

  // Gerar e salvar Resumo IA ao finalizar a HQ
  const handleGenerateComicSummary = useCallback(async () => {
    if (summaryLoading) return;
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      // Coletar diálogos já analisados pela IA nas páginas desta HQ (se houver)
      const excerpts: string[] = [];
      for (let p = 2; p <= Math.min(numPages, 40); p++) {
        const cached =
          getCachedAiPage(source.id, p, translateToPt) ||
          getCachedAiPage(source.id, p, !translateToPt);
        if (cached && cached.bubbles.length > 0) {
          const joined = cached.bubbles
            .map((b) => b.text)
            .filter(Boolean)
            .join(" | ");
          if (joined) excerpts.push(`Pág ${p}: ${joined}`);
        }
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (geminiApiKey) headers["x-gemini-api-key"] = geminiApiKey;

      const res = await fetch("/api/ai/summary", {
        method: "POST",
        headers,
        body: JSON.stringify({
          mode: "comic-summary",
          comicTitle: source.title,
          pageExcerpts: excerpts,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSummaryError(data.error || "Erro ao gerar resumo.");
        return;
      }

      const saved: SavedComicSummary = {
        id: source.id,
        title: source.title,
        synopsis: data.synopsis || "",
        highlights: Array.isArray(data.highlights) ? data.highlights : [],
        characters: Array.isArray(data.characters) ? data.characters : [],
        hook: data.hook || "",
        recommendations: Array.isArray(data.recommendations)
          ? data.recommendations
          : [],
        createdAt: Date.now(),
      };
      saveComicSummary(saved);
      setComicSummary(saved);
    } catch {
      setSummaryError("Falha de conexão ao gerar resumo.");
    } finally {
      setSummaryLoading(false);
    }
  }, [summaryLoading, numPages, source.id, source.title, translateToPt, geminiApiKey]);

  // Modo Livro: limpar balão ampliado ao trocar de página/modo/zoom
  useEffect(() => {
    setBookTappedBubble(null);
    setBookBubbleAiLoading(false);
  }, [currentPage, readerMode, zoomMode]);

  // Helper para casar um balão clicado com o balão equivalente da IA (por centro mais próximo)
  const findMatchingAiBubble = useCallback(
    (target: BubbleBox, candidates: BubbleBox[]): BubbleBox | null => {
      if (candidates.length === 0) return null;
      const tcx = target.x + target.w / 2;
      const tcy = target.y + target.h / 2;

      // 1º: algum balão IA que contenha o centro do balão clicado
      const containing = candidates.find(
        (c) =>
          tcx >= c.x - 0.02 &&
          tcx <= c.x + c.w + 0.02 &&
          tcy >= c.y - 0.02 &&
          tcy <= c.y + c.h + 0.02
      );
      if (containing) return containing;

      // 2º: balão IA com centro mais próximo (até 18% da página)
      let best: BubbleBox | null = null;
      let bestDist = 0.18;
      for (const c of candidates) {
        const d = Math.hypot(c.x + c.w / 2 - tcx, c.y + c.h / 2 - tcy);
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      return best;
    },
    []
  );

  // Modo Livro: carregar balões IA da(s) página(s) visíveis e atualizar automaticamente balão aberto!
  useEffect(() => {
    if (
      loading ||
      error ||
      numPages <= 1 ||
      zoomMode ||
      readerMode !== "book"
    ) {
      return;
    }

    let cancelled = false;
    const visiblePages: number[] = [];
    if (!isDoublePage) {
      if (currentPage > 1) visiblePages.push(currentPage);
    } else if (currentPage >= 2) {
      const leftP = currentPage % 2 === 0 ? currentPage : currentPage - 1;
      if (leftP > 1 && leftP <= numPages) visiblePages.push(leftP);
      if (leftP + 1 <= numPages) visiblePages.push(leftP + 1);
    }

    const applyAiBubblesForPage = (p: number, aiBubbles: BubbleBox[]) => {
      setBookBubblesByPage((prev) => ({ ...prev, [p]: aiBubbles }));
      // Se o usuário já clicou em um balão nesta página (ex: local ou idioma anterior), atualizar ao vivo para Texto IA!
      setBookTappedBubble((prev) => {
        if (!prev || prev.pageNumber !== p) return prev;
        const upgraded = findMatchingAiBubble(prev.bubble, aiBubbles);
        return upgraded ? { ...prev, bubble: upgraded } : prev;
      });
    };

    async function loadBookBubbles() {
      for (const p of visiblePages) {
        if (cancelled) return;
        const aiKey = `${source.id}:${p}:${translateToPt ? "pt" : "orig"}`;
        const memHit = aiPageCacheRef.current.get(aiKey);
        if (memHit) {
          applyAiBubblesForPage(p, memHit.bubbles);
          continue;
        }
        const diskHit = getCachedAiPage(source.id, p, translateToPt);
        if (diskHit) {
          const mapped: BubbleBox[] = diskHit.bubbles.map((b, idx) => ({
            ...b,
            index: idx,
            panelIndex: 0,
            source: "ai" as const,
          }));
          applyAiBubblesForPage(p, mapped);
          continue;
        }

        // Enquanto a IA analisa, disponibilizar detector local se o canvas já estiver pronto
        const pageCanvas = pageCanvasesRef.current.get(p);
        if (pageCanvas && pageCanvas.width > 40) {
          const localRes = detectSpeechBubblesFromCanvas(pageCanvas, {
            isCoverPage: false,
          });
          if (!cancelled && localRes.bubbles.length > 0) {
            setBookBubblesByPage((prev) =>
              prev[p]?.some((item) => item.source === "ai")
                ? prev
                : { ...prev, [p]: localRes.bubbles }
            );
          }
        }

        const aiData = await analyzePageWithAi(p, translateToPt, pageCanvas);
        if (!cancelled && aiData) {
          applyAiBubblesForPage(p, aiData.bubbles);
        }
      }
    }

    loadBookBubbles();
    return () => {
      cancelled = true;
    };
  }, [
    loading,
    error,
    numPages,
    zoomMode,
    readerMode,
    isDoublePage,
    currentPage,
    translateToPt,
    source.id,
    analyzePageWithAi,
    findMatchingAiBubble,
  ]);

  // Ao clicar em um balão no Modo Livro: se ainda não tiver texto IA, buscar IA imediatamente e atualizar ao vivo!
  const handleBookBubbleClick = useCallback(
    async (b: BubbleBox, pageNum: number, offsetX: number) => {
      if (
        bookTappedBubble?.pageNumber === pageNum &&
        bookTappedBubble.bubble.index === b.index
      ) {
        setBookTappedBubble(null);
        setBookBubbleAiLoading(false);
        return;
      }

      setBookTappedBubble({ bubble: b, pageNumber: pageNum, offsetX });

      if (!b.text) {
        setBookBubbleAiLoading(true);
        try {
          const pageCanvas = pageCanvasesRef.current.get(pageNum);
          const aiData = await analyzePageWithAi(
            pageNum,
            translateToPt,
            pageCanvas
          );
          if (aiData && aiData.bubbles.length > 0) {
            setBookBubblesByPage((prev) => ({
              ...prev,
              [pageNum]: aiData.bubbles,
            }));
            const upgraded = findMatchingAiBubble(b, aiData.bubbles);
            if (upgraded) {
              setBookTappedBubble((prev) =>
                prev && prev.pageNumber === pageNum
                  ? { ...prev, bubble: upgraded }
                  : prev
              );
            }
          }
        } finally {
          setBookBubbleAiLoading(false);
        }
      }
    },
    [
      bookTappedBubble,
      analyzePageWithAi,
      translateToPt,
      findMatchingAiBubble,
    ]
  );

  // Modo Livro: recortar em alta definição o balão clicado quando exibindo imagem original
  const showCrispBookTapped = Boolean(
    bookTappedBubble?.bubble.text && crispTextMode
  );

  useEffect(() => {
    if (
      readerMode !== "book" ||
      !bookTappedBubble ||
      showCrispBookTapped ||
      !bookTappedCanvasRef.current
    ) {
      return;
    }

    let cancelled = false;
    async function drawBookBubbleCrop() {
      const dst = bookTappedCanvasRef.current;
      if (!dst || !bookTappedBubble) return;

      let src = pageCanvasesRef.current.get(bookTappedBubble.pageNumber) || null;
      if (!src || src.width < 100) {
        src = document.createElement("canvas");
        const ok = await drawPageToTargetCanvas(
          bookTappedBubble.pageNumber,
          src,
          1400
        );
        if (!ok || cancelled) return;
      }

      const b = bookTappedBubble.bubble;
      const padX = Math.max(0.012, b.w * 0.08);
      const padY = Math.max(0.008, b.h * 0.08);
      const rx = Math.max(0, b.x - padX);
      const ry = Math.max(0, b.y - padY);
      const rw = Math.min(1 - rx, b.w + padX * 2);
      const rh = Math.min(1 - ry, b.h + padY * 2);

      const sx = Math.max(0, Math.floor(rx * src.width));
      const sy = Math.max(0, Math.floor(ry * src.height));
      const sw = Math.max(16, Math.min(src.width - sx, Math.ceil(rw * src.width)));
      const sh = Math.max(16, Math.min(src.height - sy, Math.ceil(rh * src.height)));

      dst.width = sw;
      dst.height = sh;
      const ctx = dst.getContext("2d");
      if (!ctx) return;

      ctx.clearRect(0, 0, sw, sh);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
    }

    drawBookBubbleCrop();
    return () => {
      cancelled = true;
    };
  }, [readerMode, bookTappedBubble, showCrispBookTapped, drawPageToTargetCanvas]);

  // Modo Balões e Livro: resetar deslocamento de arraste ao mudar de balão ou página
  useEffect(() => {
    setPopoutOffset({ x: 0, y: 0 });
  }, [currentPage, bubbleIndex, bookTappedBubble, readerMode]);

  const handlePopoutPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    popoutDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: popoutOffset.x,
      origY: popoutOffset.y,
    };
  };

  const handlePopoutPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = popoutDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    setPopoutOffset({
      x: drag.origX + (e.clientX - drag.startX),
      y: drag.origY + (e.clientY - drag.startY),
    });
  };

  const handlePopoutPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = popoutDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    popoutDragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  // Recortar em alta definição o balão clicado no Modo Quadros (quando exibindo imagem original)
  const showCrispPanelTapped = Boolean(
    panelTappedBubble?.text && crispTextMode
  );

  useEffect(() => {
    if (
      readerMode !== "panel" ||
      !panelTappedBubble ||
      showCrispPanelTapped ||
      !panelCanvasRef.current ||
      !panelTappedCanvasRef.current
    ) {
      return;
    }

    const src = panelCanvasRef.current;
    const dst = panelTappedCanvasRef.current;
    if (src.width < 10 || src.height < 10) return;

    const padX = Math.max(0.012, panelTappedBubble.w * 0.08);
    const padY = Math.max(0.008, panelTappedBubble.h * 0.08);
    const rx = Math.max(0, panelTappedBubble.x - padX);
    const ry = Math.max(0, panelTappedBubble.y - padY);
    const rw = Math.min(1 - rx, panelTappedBubble.w + padX * 2);
    const rh = Math.min(1 - ry, panelTappedBubble.h + padY * 2);

    const sx = Math.max(0, Math.floor(rx * src.width));
    const sy = Math.max(0, Math.floor(ry * src.height));
    const sw = Math.max(16, Math.min(src.width - sx, Math.ceil(rw * src.width)));
    const sh = Math.max(
      16,
      Math.min(src.height - sy, Math.ceil(rh * src.height))
    );

    dst.width = sw;
    dst.height = sh;
    const ctx = dst.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, sw, sh);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
  }, [readerMode, panelTappedBubble, showCrispPanelTapped, currentPage]);

  // Recortar o balão ativo em alta definição para o Pop-Out flutuante (quando exibindo imagem original)
  const showCrispAiBubble = Boolean(
    readerMode === "bubble" && activeBubble?.text && crispTextMode
  );

  useEffect(() => {
    if (
      readerMode !== "bubble" ||
      zoomMode ||
      bubbleFullPageView ||
      panelRendering ||
      aiAnalyzing ||
      showCrispAiBubble ||
      !activeBubble ||
      !panelCanvasRef.current ||
      !popoutCanvasRef.current
    ) {
      return;
    }

    const src = panelCanvasRef.current;
    const dst = popoutCanvasRef.current;
    if (src.width < 10 || src.height < 10) return;

    const sx = Math.max(0, Math.floor(activeBubble.x * src.width));
    const sy = Math.max(0, Math.floor(activeBubble.y * src.height));
    const sw = Math.max(
      8,
      Math.min(src.width - sx, Math.ceil(activeBubble.w * src.width))
    );
    const sh = Math.max(
      8,
      Math.min(src.height - sy, Math.ceil(activeBubble.h * src.height))
    );

    dst.width = sw;
    dst.height = sh;
    const ctx = dst.getContext("2d", { alpha: true });
    if (!ctx) return;

    ctx.clearRect(0, 0, sw, sh);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);

    if (activeBubble.mask) {
      const { width: mw, height: mh, alpha } = activeBubble.mask;
      const maskCanvas = document.createElement("canvas");
      maskCanvas.width = mw;
      maskCanvas.height = mh;
      const mCtx = maskCanvas.getContext("2d");
      if (mCtx) {
        const imgData = mCtx.createImageData(mw, mh);
        const pixels = imgData.data;
        for (let i = 0; i < alpha.length; i++) {
          pixels[i * 4 + 3] = alpha[i];
        }
        mCtx.putImageData(imgData, 0, 0);

        ctx.globalCompositeOperation = "destination-in";
        ctx.drawImage(maskCanvas, 0, 0, mw, mh, 0, 0, sw, sh);
        ctx.globalCompositeOperation = "source-over";
      }
    }
  }, [
    readerMode,
    zoomMode,
    bubbleFullPageView,
    panelRendering,
    aiAnalyzing,
    showCrispAiBubble,
    activeBubble,
    currentPage,
  ]);

  // Posição e tamanho do Pop-Out do balão (Modo Balões: página no fundo fica 100% normal!)
  const popoutGeometry = (() => {
    if (readerMode !== "bubble" || !activeBubble || bubbleFullPageView) {
      return null;
    }

    const stageW = panelStageSize.w;
    const stageH = panelStageSize.h;
    const rawW = activeBubble.w * stageW;
    const rawH = activeBubble.h * stageH;

    const maxW = stageW * 0.9;
    const maxH = stageH * 0.52;
    const baseScale = Math.max(
      1.55,
      Math.min(2.35, maxW / Math.max(rawW, 20), maxH / Math.max(rawH, 20))
    );
    const targetScale = Math.max(0.85, baseScale * bubbleZoomFactor);

    const outW = Math.min(maxW, Math.round(rawW * targetScale));
    const outH = Math.min(maxH, Math.round(rawH * targetScale));

    const centerX = (activeBubble.x + activeBubble.w / 2) * stageW;
    const centerY = (activeBubble.y + activeBubble.h / 2) * stageH;

    const margin = 8;
    const topSafeMargin = showHud ? 58 : 10;
    const left = Math.max(
      margin,
      Math.min(stageW - outW - margin, Math.round(centerX - outW / 2))
    );
    const top = Math.max(
      topSafeMargin,
      Math.min(stageH - outH - margin, Math.round(centerY - outH / 2))
    );

    return { left, top, width: outW, height: outH };
  })();

  const panelCamera = (() => {
    if (bubbleFullPageView) {
      return { dx: 0, dy: 0, s: 1 };
    }

    if (bubbleFocus) {
      const s = 2.6;
      const dx = (0.5 - bubbleFocus.x) * panelStageSize.w * s;
      const dy = (0.5 - bubbleFocus.y) * panelStageSize.h * s;
      return { dx, dy, s };
    }

    // Modo Balões: página no fundo fica sempre em tamanho normal (100%)
    if (readerMode === "bubble") {
      return { dx: 0, dy: 0, s: 1 };
    }

    // Modo Quadros: câmera faz zoom suave quadro por quadro
    const availW = Math.max(240, viewport.width - 16);
    const availH = Math.max(280, viewport.height - 84);
    const panelPixelW = activePanel.w * panelStageSize.w;
    const panelPixelH = activePanel.h * panelStageSize.h;

    const scaleX = availW / Math.max(panelPixelW, 20);
    const scaleY = availH / Math.max(panelPixelH, 20);
    const s = Math.max(1, Math.min(scaleX, scaleY, 3.0));

    const centerX = activePanel.x + activePanel.w / 2;
    const centerY = activePanel.y + activePanel.h / 2;

    const dx = (0.5 - centerX) * panelStageSize.w * s;
    const dy = (0.5 - centerY) * panelStageSize.h * s;

    return { dx, dy, s };
  })();

  const panelCameraTransform = `translate3d(${panelCamera.dx.toFixed(1)}px, ${panelCamera.dy.toFixed(1)}px, 0px) scale(${panelCamera.s.toFixed(3)})`;

  // Posição exata na tela do balão clicado no Modo Quadros (sobresai no próprio local, igual ao Modo Balões!)
  const panelTappedGeometry = (() => {
    if (
      readerMode !== "panel" ||
      !panelTappedBubble ||
      bubbleFullPageView ||
      viewport.width === 0
    ) {
      return null;
    }

    const { dx, dy, s } = panelCamera;
    const cxNorm = panelTappedBubble.x + panelTappedBubble.w / 2;
    const cyNorm = panelTappedBubble.y + panelTappedBubble.h / 2;

    const screenCx =
      viewport.width / 2 + dx + (cxNorm - 0.5) * panelStageSize.w * s;
    const screenCy =
      viewport.height / 2 + dy + (cyNorm - 0.5) * panelStageSize.h * s;

    const rawW = panelTappedBubble.w * panelStageSize.w * s;
    const rawH = panelTappedBubble.h * panelStageSize.h * s;

    const txtLen = panelTappedBubble.text?.length || 0;
    const isLong = txtLen > 160;
    const maxW = Math.min(viewport.width - 20, viewport.width * (isLong ? 0.88 : 0.8));
    const maxH = Math.round(viewport.height * 0.42);

    const outW = showCrispPanelTapped
      ? Math.min(maxW, Math.max(isLong ? 240 : 185, Math.round(rawW * 1.35)))
      : Math.min(maxW, Math.max(170, Math.round(rawW * 1.45)));
    const outH = Math.min(maxH, Math.max(64, Math.round(rawH * 1.45)));

    const margin = 10;
    const topSafe = showHud ? 62 : 12;
    const bottomSafe = showHud ? 128 : 16;

    const left = Math.max(
      margin,
      Math.min(viewport.width - outW - margin, Math.round(screenCx - outW / 2))
    );
    const top = Math.max(
      topSafe,
      Math.min(
        viewport.height - Math.min(outH, maxH) - bottomSafe,
        Math.round(screenCy - outH / 2)
      )
    );

    return { left, top, width: outW, height: outH, maxHeight: maxH };
  })();

  // Reordenar quadros ou balões (arrasta e solta ou setas ↑/↓) e salvar no cache persistente
  const reorderGuidedItems = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;

      const cacheKey = `${currentPage}:${translateToPt ? "pt" : "orig"}`;
      const aiKey = `${source.id}:${currentPage}:${translateToPt ? "pt" : "orig"}`;

      if (readerMode === "panel") {
        if (fromIndex >= panels.length || toIndex >= panels.length) return;
        const nextPanels = [...panels];
        const [moved] = nextPanels.splice(fromIndex, 1);
        nextPanels.splice(toIndex, 0, moved);
        const reindexed = nextPanels.map((p, i) => ({ ...p, index: i }));

        setPanels(reindexed);
        setPanelIndex(toIndex);
        detectionCacheRef.current.set(cacheKey, {
          panels: reindexed,
          bubbles,
        });
        aiPageCacheRef.current.set(aiKey, {
          panels: reindexed,
          bubbles,
        });
        saveCachedAiPage(source.id, currentPage, translateToPt, {
          panels: reindexed,
          bubbles: bubbles.map((b, i) => ({
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            text: b.text || "",
            kind: b.kind,
            index: i,
          })),
        });
      } else if (readerMode === "bubble") {
        if (fromIndex >= bubbles.length || toIndex >= bubbles.length) return;
        const nextBubbles = [...bubbles];
        const [moved] = nextBubbles.splice(fromIndex, 1);
        nextBubbles.splice(toIndex, 0, moved);
        const reindexed = nextBubbles.map((b, i) => ({ ...b, index: i }));

        setBubbles(reindexed);
        setBubbleIndex(toIndex);
        detectionCacheRef.current.set(cacheKey, {
          panels,
          bubbles: reindexed,
        });
        aiPageCacheRef.current.set(aiKey, {
          panels,
          bubbles: reindexed,
        });
        saveCachedAiPage(source.id, currentPage, translateToPt, {
          panels,
          bubbles: reindexed.map((b, i) => ({
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            text: b.text || "",
            kind: b.kind,
            index: i,
          })),
        });
      }
    },
    [readerMode, panels, bubbles, currentPage, translateToPt, source.id]
  );

  // Reanalisar e reordenar automaticamente APENAS a página atual via IA (com preview + confirmação)
  useEffect(() => {
    setPendingReanalyzeConfirm((prev) =>
      prev && prev.pageNumber !== currentPage ? null : prev
    );
    setReanalyzeError(null);
  }, [currentPage]);

  const handleSettingsDragDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    settingsDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: settingsPanelOffset.x,
      origY: settingsPanelOffset.y,
    };
  };

  const handleSettingsDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = settingsDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    setSettingsPanelOffset({
      x: drag.origX + (e.clientX - drag.startX),
      y: drag.origY + (e.clientY - drag.startY),
    });
  };

  const handleSettingsDragUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = settingsDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    settingsDragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleOrderDragDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    orderDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: orderPanelOffset.x,
      origY: orderPanelOffset.y,
    };
  };

  const handleOrderDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = orderDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    setOrderPanelOffset({
      x: drag.origX + (e.clientX - drag.startX),
      y: drag.origY + (e.clientY - drag.startY),
    });
  };

  const handleOrderDragUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = orderDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    orderDragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleReanalyzeCurrentPage = useCallback(async () => {
    if (reanalyzingPage || currentPage <= 1) return;
    setReanalyzingPage(true);
    setReanalyzeError(null);

    const previousSnapshot = pendingReanalyzeConfirm?.previous || {
      bubbles: [...bubbles],
      panels: [...panels],
    };
    const prevFullPageView =
      pendingReanalyzeConfirm?.prevFullPageView ?? bubbleFullPageView;

    try {
      let workCanvas = panelCanvasRef.current;
      if (!workCanvas || workCanvas.width < 32 || workCanvas.height < 32) {
        workCanvas = document.createElement("canvas");
        const rendered = await drawPageToTargetCanvas(
          currentPage,
          workCanvas,
          820
        );
        if (!rendered) {
          setReanalyzeError("Não foi possível capturar a página atual.");
          return;
        }
      }

      const aiScale = Math.min(1, 820 / Math.max(workCanvas.width, 1));
      const aiCanvas = document.createElement("canvas");
      aiCanvas.width = Math.max(64, Math.floor(workCanvas.width * aiScale));
      aiCanvas.height = Math.max(64, Math.floor(workCanvas.height * aiScale));
      const aiCtx = aiCanvas.getContext("2d");
      aiCtx?.drawImage(workCanvas, 0, 0, aiCanvas.width, aiCanvas.height);

      const dataUrl = aiCanvas.toDataURL("image/jpeg", 0.8);
      const imageBase64 = dataUrl.split(",")[1] || "";
      if (imageBase64.length < 100) {
        setReanalyzeError("Imagem da página inválida.");
        return;
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (geminiApiKey) {
        headers["x-gemini-api-key"] = geminiApiKey;
      }

      const res = await fetch("/api/ai/bubbles", {
        method: "POST",
        headers,
        body: JSON.stringify({
          imageBase64,
          mimeType: "image/jpeg",
          translateToPt,
          comicId: source.id,
          pageNumber: currentPage,
          forceRefresh: true,
          skipCacheSave: true,
        }),
      });

      if (!res.ok) {
        setReanalyzeError(
          res.status === 429
            ? "Limite temporário da IA atingido. Tente novamente em alguns segundos."
            : "Falha ao reanalisar a página com a IA."
        );
        return;
      }

      const json = (await res.json()) as {
        panels?: { x: number; y: number; w: number; h: number; index: number }[];
        bubbles?: {
          x: number;
          y: number;
          w: number;
          h: number;
          text: string;
          kind?: "speech" | "thought" | "narration" | "shout";
          shape?: BubbleShape;
          bgColor?: string;
          textColor?: string;
          borderColor?: string;
          tailPoint?: { x: number; y: number };
          index: number;
        }[];
      };

      const nextBubbles: BubbleBox[] = Array.isArray(json.bubbles)
        ? json.bubbles.map((b, idx) => ({
            ...b,
            index: idx,
            panelIndex: 0,
            source: "ai" as const,
          }))
        : [];

      const nextPanels: PanelBox[] =
        Array.isArray(json.panels) && json.panels.length > 0
          ? json.panels.map((p, idx) => ({ ...p, index: idx }))
          : panels;

      // Mostrar preview imediato na página inteira com a numeração nova para o usuário confirmar!
      setBubbles(nextBubbles);
      setPanels(nextPanels);
      setBubbleIndex(0);
      setPanelIndex(0);
      setBubbleFullPageView(true);
      setPendingReanalyzeConfirm({
        pageNumber: currentPage,
        previous: previousSnapshot,
        candidate: { bubbles: nextBubbles, panels: nextPanels },
        prevFullPageView,
      });
    } catch {
      setReanalyzeError("Erro de conexão ao reanalisar a página.");
    } finally {
      setReanalyzingPage(false);
    }
  }, [
    reanalyzingPage,
    currentPage,
    pendingReanalyzeConfirm,
    bubbles,
    panels,
    bubbleFullPageView,
    drawPageToTargetCanvas,
    geminiApiKey,
    translateToPt,
    source.id,
  ]);

  const handleConfirmReanalyze = useCallback(async () => {
    if (!pendingReanalyzeConfirm) return;
    const { pageNumber, candidate, prevFullPageView } = pendingReanalyzeConfirm;
    const cacheKey = `${pageNumber}:${translateToPt ? "pt" : "orig"}`;
    const aiKey = `${source.id}:${pageNumber}:${translateToPt ? "pt" : "orig"}`;

    detectionCacheRef.current.set(cacheKey, candidate);
    aiPageCacheRef.current.set(aiKey, candidate);

    const serializedPayload = {
      panels: candidate.panels.map((p, i) => ({
        x: p.x,
        y: p.y,
        w: p.w,
        h: p.h,
        index: i,
      })),
      bubbles: candidate.bubbles.map((b, i) => ({
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
        text: b.text || "",
        kind: b.kind,
        shape: b.shape,
        bgColor: b.bgColor,
        textColor: b.textColor,
        borderColor: b.borderColor,
        tailPoint: b.tailPoint,
        index: i,
      })),
    };

    saveCachedAiPage(source.id, pageNumber, translateToPt, serializedPayload);

    // Atualizar também o cache compartilhado no Redis
    fetch("/api/ai/cache", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        comicId: source.id,
        lang: translateToPt ? "pt" : "orig",
        pageNumber,
        data: serializedPayload,
      }),
    }).catch(() => {});

    setPendingReanalyzeConfirm(null);
    setBubbleFullPageView(prevFullPageView);
  }, [pendingReanalyzeConfirm, translateToPt, source.id]);

  const handleRevertReanalyze = useCallback(() => {
    if (!pendingReanalyzeConfirm) return;
    const { previous, prevFullPageView } = pendingReanalyzeConfirm;
    setBubbles(previous.bubbles);
    setPanels(previous.panels);
    setBubbleIndex(0);
    setPanelIndex(0);
    setBubbleFullPageView(prevFullPageView);
    setPendingReanalyzeConfirm(null);
  }, [pendingReanalyzeConfirm]);

  const handlePanelPointerAction = (
    clientX: number,
    clientY: number,
    rect: DOMRect
  ) => {
    if (panelTappedBubble) {
      setPanelTappedBubble(null);
      return;
    }

    const now = Date.now();
    const relX = (clientX - rect.left) / Math.max(rect.width, 1);

    if (
      lastTapRef.current &&
      now - lastTapRef.current.time < 300 &&
      Math.hypot(clientX - lastTapRef.current.x, clientY - lastTapRef.current.y) < 40
    ) {
      lastTapRef.current = null;
      if (bubbleFocus) {
        setBubbleFocus(null);
      } else {
        const base =
          readerMode === "panel"
            ? activePanel
            : { x: 0, y: 0, w: 1, h: 1 };
        const nx = Math.max(0.08, Math.min(0.92, base.x + base.w * relX));
        const relY = (clientY - rect.top) / Math.max(rect.height, 1);
        const ny = Math.max(0.08, Math.min(0.92, base.y + base.h * relY));
        setBubbleFocus({ x: nx, y: ny });
      }
      return;
    }

    lastTapRef.current = { x: clientX, y: clientY, time: now };

    if (bubbleFocus) {
      setBubbleFocus(null);
      return;
    }

    if (relX < 0.28) {
      goPrev();
    } else if (relX > 0.72) {
      goNext();
    } else {
      setShowHud((h) => !h);
    }
  };

  return (
    <div
      ref={readerRootRef}
      className="fixed inset-0 z-50 flex flex-col bg-[#08080a] text-zinc-100 select-none overflow-hidden"
    >
      {/* Barra superior (HUD) */}
      <header
        className={`fixed top-0 left-0 right-0 z-30 flex items-center justify-between gap-2 px-3 py-3 bg-gradient-to-b from-black/95 via-black/75 to-transparent transition-all duration-200 ${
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
              <p className="text-[11px] text-zinc-400 flex items-center gap-1.5">
                <span>
                  Página {currentPage} de {numPages} •{" "}
                  {source.format.toUpperCase()}
                </span>
                {isOfflinePlayback && (
                  <span className="inline-flex items-center gap-0.5 text-emerald-400 font-medium">
                    <WifiOff className="w-3 h-3" />
                    Offline
                  </span>
                )}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Botão "Quem é?" (Raio-X de Personagens + Página de Elenco + Ficha Técnica) */}
          <button
            onClick={handleOpenCharacterScanner}
            className={`flex items-center gap-1 px-2 sm:px-2.5 h-9 rounded-full text-xs font-semibold border transition active:scale-95 ${
              askAiOpen
                ? "bg-amber-500 border-amber-400 text-zinc-950"
                : "bg-zinc-900/90 border-zinc-700/70 text-zinc-200"
            }`}
            title="Quem é? Escanear personagens da página / elenco e ver ficha técnica"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Quem é?</span>
          </button>

          {/* Botão dar nota (0-10) */}
          <button
            onClick={() => {
              setAskAiOpen(false);
              setRatingModalOpen((v) => !v);
            }}
            className={`flex items-center gap-1 px-2.5 h-9 rounded-full text-xs font-semibold border transition active:scale-95 ${
              userScore !== null
                ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                : "bg-zinc-900/90 border-zinc-700/70 text-zinc-200"
            }`}
            title="Dar nota para esta HQ (0 a 10)"
          >
            <Star
              className={`w-3.5 h-3.5 ${userScore !== null ? "fill-amber-400 text-amber-400" : ""}`}
            />
            <span>{userScore !== null ? `${userScore}/10` : "Nota"}</span>
          </button>

          {/* Seletor com todos os 4 modos: Livro | Quadros | Balões | Scroll */}
          <div className="inline-flex items-center p-0.5 rounded-full bg-zinc-900/95 border border-zinc-700/70">
            <button
              onClick={() => selectReaderMode("book")}
              className={`flex items-center gap-1 px-2 sm:px-2.5 h-8 rounded-full text-[11px] font-semibold transition ${
                readerMode === "book" && !zoomMode
                  ? "bg-red-600 text-white shadow"
                  : "text-zinc-300 hover:text-white"
              }`}
              title="Modo Livro 3D"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Livro</span>
            </button>
            <button
              onClick={() => selectReaderMode("panel")}
              className={`flex items-center gap-1 px-2 sm:px-2.5 h-8 rounded-full text-[11px] font-semibold transition ${
                readerMode === "panel" && !zoomMode
                  ? "bg-red-600 text-white shadow"
                  : "text-zinc-300 hover:text-white"
              }`}
              title="Modo Quadros — zoom automático quadro a quadro"
            >
              <Focus className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Quadros</span>
            </button>
            <button
              onClick={() => selectReaderMode("bubble")}
              className={`flex items-center gap-1 px-2 sm:px-2.5 h-8 rounded-full text-[11px] font-semibold transition ${
                readerMode === "bubble" && !zoomMode
                  ? "bg-red-600 text-white shadow"
                  : "text-zinc-300 hover:text-white"
              }`}
              title="Modo Balões — página fixa e apenas o balão salta ampliado"
            >
              <MessageSquareText className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Balões</span>
            </button>
            <button
              onClick={() => selectReaderMode("scroll")}
              className={`flex items-center gap-1 px-2 sm:px-2.5 h-8 rounded-full text-[11px] font-semibold transition ${
                readerMode === "scroll" && !zoomMode
                  ? "bg-red-600 text-white shadow"
                  : "text-zinc-300 hover:text-white"
              }`}
              title="Modo Contínuo (Scroll)"
            >
              <ScrollText className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Scroll</span>
            </button>
          </div>

          {/* Modo Zoom */}
          <button
            onClick={() => setZoomMode((z) => !z)}
            className={`flex items-center gap-1.5 px-2.5 h-9 rounded-full text-xs font-medium border transition active:scale-95 ${
              zoomMode
                ? "bg-red-600 border-red-500 text-white"
                : "bg-zinc-900/90 border-zinc-700/70 text-zinc-200"
            }`}
            title={zoomMode ? "Sair do zoom" : "Dar zoom nos balões"}
          >
            <ZoomIn className="w-4 h-4" />
            <span className="hidden sm:inline">
              {zoomMode ? "Sair Zoom" : "Zoom"}
            </span>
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

        {/* MODO 1: Livro 3D (PageFlip) + Zoom sob demanda ao clicar em qualquer balão */}
        {!loading && !error && !zoomMode && readerMode === "book" && (
          <div
            className="relative w-full h-full flex items-center justify-center"
            onClick={() => {
              if (bookTappedBubble) setBookTappedBubble(null);
            }}
            onDoubleClick={() => setShowHud((h) => !h)}
          >
            <div className="relative flex items-center justify-center">
              <div ref={bookContainerRef} className="hq-book-stage" />

              {/* Overlay leve de balões clicáveis alinhado às páginas visíveis (não bloqueia o virar de página!) */}
              {pageWidth > 0 && pageHeight > 0 && (
                (() => {
                  const stageW = isDoublePage ? pageWidth * 2 : pageWidth;
                  const stageH = pageHeight;
                  const visibleSlots: { pageNum: number; offsetX: number }[] = [];
                  if (!isDoublePage) {
                    if (currentPage > 1) {
                      visibleSlots.push({ pageNum: currentPage, offsetX: 0 });
                    }
                  } else if (currentPage >= 2) {
                    const leftP =
                      currentPage % 2 === 0 ? currentPage : currentPage - 1;
                    if (leftP > 1 && leftP <= numPages) {
                      visibleSlots.push({ pageNum: leftP, offsetX: 0 });
                    }
                    if (leftP + 1 <= numPages) {
                      visibleSlots.push({
                        pageNum: leftP + 1,
                        offsetX: pageWidth,
                      });
                    }
                  }

                  return (
                    <div
                      style={{ width: `${stageW}px`, height: `${stageH}px` }}
                      className="pointer-events-none absolute inset-0 m-auto z-20"
                    >
                      {visibleSlots.map(({ pageNum, offsetX }) =>
                        (bookBubblesByPage[pageNum] || []).map((b, idx) => {
                          const isSelected =
                            bookTappedBubble?.pageNumber === pageNum &&
                            bookTappedBubble.bubble.index === b.index;
                          return (
                            <button
                              key={`book-hit-${pageNum}-${idx}`}
                              type="button"
                              onPointerDown={(e) => e.stopPropagation()}
                              onMouseDown={(e) => e.stopPropagation()}
                              onTouchStart={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleBookBubbleClick(b, pageNum, offsetX);
                              }}
                              style={{
                                left: `${offsetX + b.x * pageWidth}px`,
                                top: `${b.y * pageHeight}px`,
                                width: `${Math.max(24, b.w * pageWidth)}px`,
                                height: `${Math.max(20, b.h * pageHeight)}px`,
                              }}
                              aria-label={
                                b.text
                                  ? `Ampliar balão: ${b.text.slice(0, 40)}`
                                  : `Ampliar balão ${idx + 1}`
                              }
                              title="Clique para dar zoom neste balão"
                              className={`pointer-events-auto absolute rounded-xl cursor-pointer transition ${
                                isSelected
                                  ? "bg-amber-400/15 border border-amber-400/70"
                                  : "bg-transparent hover:bg-amber-400/15 hover:border hover:border-amber-400/55"
                              }`}
                            />
                          );
                        })
                      )}

                      {/* Pop-Out do balão clicado no Modo Livro (idêntico ao Modo Balões: formato + cor fiel, cauda dinâmica, arrastável!) */}
                      {bookTappedBubble &&
                        (showCrispBookTapped ? (
                          <ComicBubblePopout
                            key={`book-ai-${bookTappedBubble.pageNumber}-${bookTappedBubble.bubble.index}-${translateToPt}`}
                            bubble={bookTappedBubble.bubble}
                            sourceCanvas={
                              pageCanvasesRef.current.get(
                                bookTappedBubble.pageNumber
                              ) || null
                            }
                            stageW={stageW}
                            stageH={stageH}
                            pageW={pageWidth}
                            pageH={pageHeight}
                            pageOffsetX={bookTappedBubble.offsetX}
                            zoomFactor={bubbleZoomFactor}
                            dragOffset={popoutOffset}
                            topSafeMargin={8}
                            onPointerDown={handlePopoutPointerDown}
                            onPointerMove={handlePopoutPointerMove}
                            onPointerUp={handlePopoutPointerUp}
                            onResetPosition={() =>
                              setPopoutOffset({ x: 0, y: 0 })
                            }
                            zIndexBase={25}
                          />
                        ) : (
                          (() => {
                            const b = bookTappedBubble.bubble;
                            const offX = bookTappedBubble.offsetX;
                            const rawW = b.w * pageWidth;
                            const rawH = b.h * pageHeight;
                            const maxW = Math.min(
                              stageW * 0.9,
                              pageWidth * 0.94
                            );
                            const maxH = stageH * 0.52;
                            const baseScale = Math.max(
                              1.55,
                              Math.min(
                                2.35,
                                maxW / Math.max(rawW, 20),
                                maxH / Math.max(rawH, 20)
                              )
                            );
                            const targetScale = Math.max(
                              0.85,
                              baseScale * bubbleZoomFactor
                            );
                            const imgW = Math.min(
                              maxW,
                              Math.round(rawW * targetScale)
                            );
                            const imgH = Math.min(
                              maxH,
                              Math.round(rawH * targetScale)
                            );
                            const centerX = offX + (b.x + b.w / 2) * pageWidth;
                            const centerY = (b.y + b.h / 2) * pageHeight;
                            const clampedLeft = Math.max(
                              8,
                              Math.min(
                                stageW - imgW - 8,
                                Math.round(centerX - imgW / 2)
                              )
                            );
                            const clampedTop = Math.max(
                              showHud ? 54 : 8,
                              Math.min(
                                stageH - imgH - 8,
                                Math.round(centerY - imgH / 2)
                              )
                            );
                            return (
                              <div
                                onPointerDown={handlePopoutPointerDown}
                                onPointerMove={handlePopoutPointerMove}
                                onPointerUp={handlePopoutPointerUp}
                                onPointerCancel={handlePopoutPointerUp}
                                onMouseDown={(e) => e.stopPropagation()}
                                onTouchStart={(e) => e.stopPropagation()}
                                onTouchEnd={(e) => e.stopPropagation()}
                                onClick={(e) => e.stopPropagation()}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  setPopoutOffset({ x: 0, y: 0 });
                                }}
                                style={{
                                  left: `${clampedLeft + popoutOffset.x}px`,
                                  top: `${clampedTop + popoutOffset.y}px`,
                                  width: `${imgW}px`,
                                  height: `${imgH}px`,
                                }}
                                title="Arraste para mover o balão (duplo toque centraliza, toque fora fecha)"
                                className="hq-bubble-popout pointer-events-auto cursor-grab active:cursor-grabbing touch-none absolute z-[25]"
                              >
                                <canvas
                                  ref={bookTappedCanvasRef}
                                  className="w-full h-full block object-contain rounded-xl pointer-events-none"
                                />
                              </div>
                            );
                          })()
                        ))}
                    </div>
                  );
                })()
              )}
            </div>

            {/* Zonas laterais sutis de toque rápido (ler com 1 mão) */}
            <button
              onClick={goPrev}
              disabled={currentPage <= 1}
              aria-label="Toque para página anterior"
              className="fixed left-0 top-20 bottom-24 w-10 sm:w-14 z-20 opacity-0 active:opacity-15 bg-white transition disabled:pointer-events-none"
            />
            <button
              onClick={goNext}
              disabled={currentPage >= numPages}
              aria-label="Toque para próxima página"
              className="fixed right-0 top-20 bottom-24 w-10 sm:w-14 z-20 opacity-0 active:opacity-15 bg-white transition disabled:pointer-events-none"
            />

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

        {/* MODOS 2 & 3: Quadros (Smart Panel) e Balões (Bubble Zoom Pop-Out) */}
        {!loading && !error && !zoomMode && isGuidedMode && (
          <div
            className="relative w-full h-full flex items-center justify-center overflow-hidden bg-black touch-none"
            onTouchStart={(e) => {
              const t = e.touches[0];
              if (t) {
                touchStartRef.current = {
                  x: t.clientX,
                  y: t.clientY,
                  time: Date.now(),
                };
              }
            }}
            onTouchEnd={(e) => {
              const start = touchStartRef.current;
              const t = e.changedTouches[0];
              touchStartRef.current = null;
              if (!start || !t) return;

              const dx = t.clientX - start.x;
              const dy = t.clientY - start.y;
              if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                if (dx < 0) goNext();
                else goPrev();
              }
            }}
            onClick={(e) => {
              if (bubbleFullPageView) return;
              const rect = e.currentTarget.getBoundingClientRect();
              handlePanelPointerAction(e.clientX, e.clientY, rect);
            }}
          >
            <div
              style={{
                width: `${panelStageSize.w}px`,
                height: `${panelStageSize.h}px`,
                transform: panelCameraTransform,
                transition: "transform 360ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
              className="relative shrink-0 will-change-transform"
            >
              <canvas
                ref={panelCanvasRef}
                className="w-full h-full block object-contain rounded-sm shadow-2xl"
              />

              {/* Modo Balões: Pop-Out flutuante APENAS do balão ativo sobre a página em tamanho normal */}
              {readerMode === "bubble" &&
                !bubbleFullPageView &&
                !bubbleFocus &&
                !panelRendering &&
                !aiAnalyzing &&
                activeBubble &&
                popoutGeometry &&
                (showCrispAiBubble ? (
                  <ComicBubblePopout
                    key={`ai-${currentPage}-${bubbleIndex}-${translateToPt}`}
                    bubble={activeBubble}
                    sourceCanvas={panelCanvasRef.current}
                    stageW={panelStageSize.w}
                    stageH={panelStageSize.h}
                    pageW={panelStageSize.w}
                    pageH={panelStageSize.h}
                    zoomFactor={bubbleZoomFactor}
                    dragOffset={popoutOffset}
                    topSafeMargin={8}
                    onPointerDown={handlePopoutPointerDown}
                    onPointerMove={handlePopoutPointerMove}
                    onPointerUp={handlePopoutPointerUp}
                    onResetPosition={() => setPopoutOffset({ x: 0, y: 0 })}
                    zIndexBase={20}
                  />
                ) : (
                  <div
                    key={`img-${currentPage}-${bubbleIndex}`}
                    onPointerDown={handlePopoutPointerDown}
                    onPointerMove={handlePopoutPointerMove}
                    onPointerUp={handlePopoutPointerUp}
                    onPointerCancel={handlePopoutPointerUp}
                    onTouchStart={(e) => e.stopPropagation()}
                    onTouchEnd={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setPopoutOffset({ x: 0, y: 0 });
                    }}
                    style={{
                      left: `${popoutGeometry.left + popoutOffset.x}px`,
                      top: `${popoutGeometry.top + popoutOffset.y}px`,
                      width: `${popoutGeometry.width}px`,
                      height: `${popoutGeometry.height}px`,
                    }}
                    title="Arraste para mover o balão e ver o quadro atrás (duplo toque centraliza)"
                    className="hq-bubble-popout pointer-events-auto cursor-grab active:cursor-grabbing touch-none absolute z-20"
                  >
                    <canvas
                      ref={popoutCanvasRef}
                      className="w-full h-full block object-contain rounded-xl pointer-events-none"
                    />
                  </div>
                ))}

              {/* Modo Quadros: balões clicáveis dentro do quadro em zoom (toque para ampliar com ou sem IA!) */}
              {readerMode === "panel" &&
                !bubbleFullPageView &&
                !panelRendering &&
                !aiAnalyzing &&
                bubbles.length > 0 &&
                bubbles
                  .filter((b) => {
                    const cx = b.x + b.w / 2;
                    const cy = b.y + b.h / 2;
                    const pad = 0.025;
                    return (
                      cx >= activePanel.x - pad &&
                      cx <= activePanel.x + activePanel.w + pad &&
                      cy >= activePanel.y - pad &&
                      cy <= activePanel.y + activePanel.h + pad
                    );
                  })
                  .map((b, idx) => {
                    const showInlineAi = Boolean(panelBubbleOverlay && b.text);
                    const isSelected = panelTappedBubble?.index === b.index;
                    return (
                      <button
                        type="button"
                        key={`panel-hit-b-${currentPage}-${panelIndex}-${idx}-${translateToPt}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPanelTappedBubble((prev) =>
                            prev?.index === b.index ? null : b
                          );
                        }}
                        style={{
                          left: `${Math.max(0.5, b.x * 100)}%`,
                          top: `${Math.max(0.5, b.y * 100)}%`,
                          width: `${Math.min(
                            96,
                            Math.max(b.w * 100, showInlineAi ? 14 : 6)
                          )}%`,
                          minHeight: `${b.h * 100}%`,
                        }}
                        aria-label={
                          b.text
                            ? `Ampliar balão: ${b.text.slice(0, 40)}`
                            : `Ampliar balão ${idx + 1}`
                        }
                        title="Clique para dar zoom neste balão"
                        className={
                          showInlineAi
                            ? `absolute z-20 flex items-center justify-center px-1.5 py-1 text-center leading-[1.15] tracking-tight shadow-md cursor-pointer transition active:scale-95 ${
                                b.kind === "narration"
                                  ? "rounded-sm bg-amber-100/95 text-zinc-950 border border-zinc-950 font-semibold"
                                  : b.kind === "thought"
                                    ? "rounded-2xl bg-white/95 text-zinc-950 border border-dashed border-zinc-800 italic font-medium"
                                    : b.kind === "shout"
                                      ? "rounded-xl bg-white/95 text-zinc-950 border-2 border-red-600 font-black uppercase"
                                      : "rounded-xl bg-white/95 text-zinc-950 border border-zinc-900 font-bold uppercase"
                              }`
                            : `absolute z-20 rounded-xl cursor-pointer transition ${
                                isSelected
                                  ? "bg-amber-400/20 border-2 border-amber-400"
                                  : "bg-transparent hover:bg-amber-400/15 hover:border hover:border-amber-400/60"
                              }`
                        }
                      >
                        {showInlineAi && (
                          <span className="block text-[7px] sm:text-[8.5px] break-words">
                            {b.text}
                          </span>
                        )}
                      </button>
                    );
                  })}

              {/* Sobreposição interativa na visão "Página inteira" (Quadros ou Balões numerados) */}
              {bubbleFullPageView &&
                (readerMode === "panel" ? panels : bubbles).map((box, idx) => {
                  const isActive =
                    readerMode === "panel"
                      ? idx === panelIndex
                      : idx === bubbleIndex;
                  return (
                    <button
                      key={idx}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (readerMode === "panel") setPanelIndex(idx);
                        else setBubbleIndex(idx);
                        setBubbleFullPageView(false);
                      }}
                      style={{
                        left: `${box.x * 100}%`,
                        top: `${box.y * 100}%`,
                        width: `${box.w * 100}%`,
                        height: `${box.h * 100}%`,
                      }}
                      className={`absolute border-2 rounded-md transition flex items-start justify-start p-0.5 ${
                        isActive
                          ? "border-red-500 bg-red-500/20"
                          : "border-amber-400/85 bg-amber-400/15 hover:bg-amber-400/30"
                      }`}
                    >
                      <span className="px-1.5 py-0.2 rounded bg-red-600 text-white text-[10px] font-extrabold shadow">
                        {idx + 1}
                      </span>
                    </button>
                  );
                })}
            </div>

            {panelRendering && (
              <div className="fixed inset-0 z-20 flex items-center justify-center pointer-events-none">
                <Loader2 className="w-8 h-8 text-red-500 animate-spin" />
              </div>
            )}

            {/* Pop-Out de Zoom no próprio local do balão clicado no Modo Quadros (sem esmaecer o fundo, igual ao Modo Balões!) */}
            {readerMode === "panel" &&
              panelTappedBubble &&
              panelTappedGeometry && (
                <div
                  key={`panel-popout-${currentPage}-${panelTappedBubble.index}-${translateToPt}-${showCrispPanelTapped}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPanelTappedBubble(null);
                  }}
                  style={{
                    left: `${panelTappedGeometry.left}px`,
                    top: `${panelTappedGeometry.top}px`,
                    width: `${panelTappedGeometry.width}px`,
                  }}
                  className="hq-bubble-popout fixed z-30 flex flex-col items-center cursor-pointer"
                >
                  {showCrispPanelTapped ? (
                    (() => {
                      const txtLen = panelTappedBubble.text?.length || 0;
                      const isLong = txtLen > 160;
                      const isMedium = txtLen > 75 && txtLen <= 160;
                      return (
                        <div
                          style={{
                            maxHeight: `${panelTappedGeometry.maxHeight}px`,
                          }}
                          className={`w-full overflow-y-auto text-center tracking-tight ${
                            isLong
                              ? "px-2.5 py-1.5 leading-tight"
                              : isMedium
                                ? "px-3 py-2 leading-snug"
                                : "px-3.5 py-2.5 leading-snug"
                          } ${
                            panelTappedBubble.kind === "narration"
                              ? "rounded-md bg-amber-100/95 text-zinc-950 border-2 border-zinc-950 font-semibold"
                              : panelTappedBubble.kind === "thought"
                                ? "rounded-2xl bg-white/95 text-zinc-950 border-2 border-dashed border-zinc-800 italic font-medium"
                                : panelTappedBubble.kind === "shout"
                                  ? "rounded-2xl bg-white/95 text-zinc-950 border-[3px] border-red-600 font-black uppercase"
                                  : "rounded-[20px] bg-white/95 text-zinc-950 border-2 border-zinc-950 font-bold uppercase"
                          }`}
                        >
                          <span
                            className={`block break-words ${
                              isLong
                                ? "text-[11px] sm:text-xs"
                                : isMedium
                                  ? "text-xs sm:text-[13px]"
                                  : "text-[13px] sm:text-sm"
                            }`}
                          >
                            {panelTappedBubble.text}
                          </span>
                        </div>
                      );
                    })()
                  ) : (
                    <canvas
                      ref={panelTappedCanvasRef}
                      style={{
                        maxHeight: `${panelTappedGeometry.maxHeight}px`,
                      }}
                      className="w-full h-auto object-contain rounded-xl block"
                    />
                  )}

                  {panelTappedBubble.text && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCrispTextMode((v) => !v);
                      }}
                      className={`mt-1.5 flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[10px] font-semibold shadow-lg transition active:scale-95 ${
                        crispTextMode
                          ? "bg-amber-500 border-amber-400 text-zinc-950"
                          : "bg-zinc-900/95 border-zinc-700 text-zinc-100"
                      }`}
                    >
                      <Type className="w-3 h-3" />
                      <span>{crispTextMode ? "Texto IA" : "Original"}</span>
                    </button>
                  )}
                </div>
              )}

            {/* Aviso discreto apenas quando a página atual ainda está sendo lida pela IA (nunca cobre o topo!) */}
            {aiAnalyzing && (
              <div className="fixed bottom-28 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/85 backdrop-blur-md border border-amber-500/35 text-[11px] font-semibold text-amber-300 shadow-lg">
                  <Sparkles className="w-3.5 h-3.5 animate-pulse" />
                  <span>IA analisando página {currentPage}...</span>
                </span>
              </div>
            )}

            {/* Painel de Lista/Ordem dos Balões ou Quadros (arrastável para qualquer canto da tela!) */}
            {isGuidedMode &&
              bubbleListOpen &&
              (readerMode === "panel" ? panels.length > 0 : bubbles.length > 0) && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    transform: `translate3d(calc(-50% + ${orderPanelOffset.x}px), ${orderPanelOffset.y}px, 0)`,
                  }}
                  className="fixed bottom-32 left-1/2 z-40 w-[calc(100vw-24px)] max-w-md rounded-2xl bg-zinc-950/95 backdrop-blur-md border border-zinc-700 shadow-2xl p-3.5 space-y-2 max-h-[52dvh] flex flex-col"
                >
                  <div
                    onPointerDown={handleOrderDragDown}
                    onPointerMove={handleOrderDragMove}
                    onPointerUp={handleOrderDragUp}
                    onPointerCancel={handleOrderDragUp}
                    onDoubleClick={() => setOrderPanelOffset({ x: 0, y: 0 })}
                    title="Arraste para mover o painel (duplo clique para centralizar)"
                    className="flex items-center justify-between pb-1.5 border-b border-zinc-800 cursor-grab active:cursor-grabbing touch-none select-none shrink-0"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <GripHorizontal className="w-4 h-4 text-zinc-500 shrink-0" />
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                          <ListOrdered className="w-4 h-4 text-red-500 shrink-0" />
                          {readerMode === "panel"
                            ? `Ordem dos Quadros — Pág. ${currentPage}`
                            : `Ordem dos Balões — Pág. ${currentPage}`}
                        </span>
                        <span className="text-[10px] text-zinc-400 block truncate">
                          Arraste esta barra para mover • use ↑/↓ nos itens
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setBubbleListOpen(false)}
                      className="text-zinc-400 hover:text-white p-1"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Botão de Reordenar Automaticamente (IA) + Confirmação */}
                  {currentPage > 1 && (
                    <div className="shrink-0 space-y-1.5">
                      {pendingReanalyzeConfirm?.pageNumber === currentPage ? (
                        <div className="rounded-xl bg-amber-500/10 border border-amber-500/40 p-2.5 space-y-2">
                          <p className="text-[11px] font-semibold text-amber-200">
                            Nova ordem gerada pela IA! Confira os números na página — está correta?
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={handleConfirmReanalyze}
                              className="flex-1 flex items-center justify-center gap-1 h-7 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition active:scale-95"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Sim, confirmar</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleRevertReanalyze}
                              className="flex-1 flex items-center justify-center gap-1 h-7 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-semibold transition active:scale-95"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Desfazer</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={handleReanalyzeCurrentPage}
                          disabled={reanalyzingPage}
                          className="w-full flex items-center justify-center gap-1.5 h-8 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-semibold transition active:scale-95 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              reanalyzingPage ? "animate-spin" : ""
                            }`}
                          />
                          <span>
                            {reanalyzingPage
                              ? "Reordenando página com IA..."
                              : "Reordenar página novamente (IA)"}
                          </span>
                        </button>
                      )}
                      {reanalyzeError && (
                        <p className="text-[11px] text-red-400">
                          {reanalyzeError}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="space-y-1.5 overflow-y-auto pr-0.5">
                    {readerMode === "panel"
                      ? panels.map((_, idx) => (
                          <div
                            key={idx}
                            draggable
                            onDragStart={() => setDragItemIndex(idx)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={() => {
                              if (dragItemIndex !== null) {
                                reorderGuidedItems(dragItemIndex, idx);
                              }
                              setDragItemIndex(null);
                            }}
                            onDragEnd={() => setDragItemIndex(null)}
                            className={`w-full flex items-center gap-2 p-2 rounded-xl border transition ${
                              dragItemIndex === idx
                                ? "opacity-50 border-amber-400 bg-zinc-800"
                                : idx === panelIndex
                                  ? "bg-red-600/20 border-red-500/60 text-white"
                                  : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700"
                            }`}
                          >
                            <GripVertical className="w-4 h-4 text-zinc-500 shrink-0 cursor-grab active:cursor-grabbing" />
                            <button
                              type="button"
                              onClick={() => {
                                setPanelIndex(idx);
                                setBubbleFullPageView(false);
                                setBubbleListOpen(false);
                              }}
                              className="flex-1 flex items-center gap-2 text-left min-w-0"
                            >
                              <span className="w-6 h-6 rounded-lg bg-red-600 text-white text-xs font-extrabold flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <span className="text-xs font-medium truncate">
                                Quadro #{idx + 1}
                              </span>
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => reorderGuidedItems(idx, idx - 1)}
                                className="w-6 h-6 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-30 flex items-center justify-center text-zinc-200"
                                aria-label="Mover para cima"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === panels.length - 1}
                                onClick={() => reorderGuidedItems(idx, idx + 1)}
                                className="w-6 h-6 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-30 flex items-center justify-center text-zinc-200"
                                aria-label="Mover para baixo"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))
                      : bubbles.map((b, idx) => (
                          <div
                            key={idx}
                            draggable
                            onDragStart={() => setDragItemIndex(idx)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={() => {
                              if (dragItemIndex !== null) {
                                reorderGuidedItems(dragItemIndex, idx);
                              }
                              setDragItemIndex(null);
                            }}
                            onDragEnd={() => setDragItemIndex(null)}
                            className={`w-full flex items-center gap-2 p-2 rounded-xl border transition ${
                              dragItemIndex === idx
                                ? "opacity-50 border-amber-400 bg-zinc-800"
                                : idx === bubbleIndex
                                  ? "bg-red-600/20 border-red-500/60 text-white"
                                  : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700"
                            }`}
                          >
                            <GripVertical className="w-4 h-4 text-zinc-500 shrink-0 cursor-grab active:cursor-grabbing" />
                            <button
                              type="button"
                              onClick={() => {
                                setBubbleIndex(idx);
                                setBubbleFullPageView(false);
                                setBubbleListOpen(false);
                              }}
                              className="flex-1 flex items-start gap-2 text-left min-w-0"
                            >
                              <span className="w-6 h-6 rounded-lg bg-red-600 text-white text-xs font-extrabold flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <span className="text-xs leading-snug line-clamp-2">
                                {b.text || `Balão #${idx + 1}`}
                              </span>
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => reorderGuidedItems(idx, idx - 1)}
                                className="w-6 h-6 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-30 flex items-center justify-center text-zinc-200"
                                aria-label="Mover para cima"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === bubbles.length - 1}
                                onClick={() => reorderGuidedItems(idx, idx + 1)}
                                className="w-6 h-6 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-30 flex items-center justify-center text-zinc-200"
                                aria-label="Mover para baixo"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                  </div>
                </div>
              )}
          </div>
        )}

        {/* MODO 3: Leitura Contínua (Scroll vertical) */}
        {!loading && !error && !zoomMode && readerMode === "scroll" && (
          <div
            ref={scrollContainerRef}
            onClick={() => setShowHud((h) => !h)}
            className="w-full h-full overflow-y-auto bg-black pt-14 pb-32"
          >
            <div className="max-w-3xl mx-auto flex flex-col items-center gap-2 px-1 sm:px-4">
              {Array.from({ length: numPages }, (_, idx) => {
                const pageNum = idx + 1;
                return (
                  <div
                    key={pageNum}
                    data-scroll-page={pageNum}
                    style={{ aspectRatio: `${pageRatio}` }}
                    className="relative w-full bg-zinc-950 flex items-center justify-center overflow-hidden rounded-sm"
                  >
                    <span className="absolute text-2xl font-bold text-white/10">
                      {pageNum}
                    </span>
                    <canvas
                      ref={(el) => {
                        if (el) {
                          scrollCanvasesRef.current.set(pageNum, el);
                        } else {
                          scrollCanvasesRef.current.delete(pageNum);
                        }
                      }}
                      className="relative z-10 w-full h-full object-contain block"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* MODO 3: Zoom nos balões */}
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

        {/* Scanner de Personagens ("Quem é?" — Raio-X visual + Página de Elenco + Ficha Técnica) */}
        {askAiOpen && scanPageDataUrl && (
          <CharacterScannerModal
            pageDataUrl={scanPageDataUrl}
            comicTitle={source.title}
            pageNumber={currentPage}
            geminiApiKey={geminiApiKey}
            cachedScan={
              characterScanCacheRef.current.get(`${source.id}:${currentPage}`) ||
              null
            }
            onScanComplete={(res) => {
              characterScanCacheRef.current.set(
                `${source.id}:${currentPage}`,
                res
              );
            }}
            onClose={() => setAskAiOpen(false)}
          />
        )}

        {/* Modal rápido de avaliação (acionado pelo botão Nota no topo) */}
        {ratingModalOpen && !isFinished && (
          <div className="fixed inset-x-3 top-16 z-40 max-w-md mx-auto">
            <div className="rounded-2xl bg-zinc-900/95 backdrop-blur-md border border-zinc-700 shadow-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                  <Star className="w-4 h-4 fill-amber-400" />
                  Avaliar HQ (0 a 10)
                </span>
                <button
                  onClick={() => setRatingModalOpen(false)}
                  className="text-zinc-500 hover:text-zinc-200"
                  aria-label="Fechar avaliação"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-11 gap-1">
                {Array.from({ length: 11 }, (_, n) => (
                  <button
                    key={n}
                    onClick={() => handleRateComic(n)}
                    className={`h-8 rounded-lg text-xs font-bold transition active:scale-90 ${
                      userScore === n
                        ? "bg-amber-500 text-zinc-950 shadow"
                        : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={userNote}
                  onChange={(e) => setUserNote(e.target.value)}
                  onBlur={() => {
                    if (userScore !== null) handleRateComic(userScore, userNote);
                  }}
                  placeholder="Observação opcional (ex: arte incrível, arco dos Illuminati)..."
                  className="flex-1 h-9 px-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                />
                {userScore !== null && (
                  <button
                    onClick={() => {
                      handleRateComic(userScore, userNote);
                      setRatingModalOpen(false);
                    }}
                    className="px-3 h-9 rounded-xl bg-amber-500 text-zinc-950 text-xs font-bold shrink-0"
                  >
                    Salvar
                  </button>
                )}
              </div>

              {ratingSavedFeedback && (
                <p className="text-[11px] text-emerald-400 font-medium">
                  Nota {userScore}/10 salva com sucesso!
                </p>
              )}
            </div>
          </div>
        )}

        {/* Banner flutuante de Fim da Edição + Nota (0-10) + Próxima da sequência */}
        {isFinished && !dismissedEndBanner && (
          <div className="fixed bottom-24 left-3 right-3 z-40 max-w-md mx-auto">
            <div className="rounded-2xl bg-zinc-900/95 backdrop-blur-md border border-zinc-700 shadow-2xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-400">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span className="text-xs font-bold uppercase tracking-wider">
                    Edição concluída
                  </span>
                </div>
                <button
                  onClick={() => setDismissedEndBanner(true)}
                  className="text-zinc-500 hover:text-zinc-200"
                  aria-label="Fechar aviso"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Bloco de Nota (0 a 10) */}
              <div className="rounded-xl bg-black/40 border border-zinc-800 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-zinc-300 flex items-center gap-1">
                    <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                    Que nota você dá para esta HQ?
                  </span>
                  {userScore !== null && (
                    <span className="text-xs font-bold text-amber-400">
                      {userScore}/10 {ratingSavedFeedback ? "✓" : ""}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-11 gap-1">
                  {Array.from({ length: 11 }, (_, n) => (
                    <button
                      key={n}
                      onClick={() => handleRateComic(n)}
                      className={`h-7 rounded-md text-[11px] font-bold transition active:scale-90 ${
                        userScore === n
                          ? "bg-amber-500 text-zinc-950 shadow"
                          : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  value={userNote}
                  onChange={(e) => setUserNote(e.target.value)}
                  onBlur={() => {
                    if (userScore !== null) handleRateComic(userScore, userNote);
                  }}
                  placeholder="Observação rápida (opcional)..."
                  className="w-full h-8 px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                />
              </div>

              {/* Bloco de Resumo IA da edição (salvo no Diário de Leitura) */}
              <div className="rounded-xl bg-black/40 border border-zinc-800 p-3 space-y-2">
                {comicSummary ? (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-amber-400 flex items-center gap-1">
                        <Sparkles className="w-3.5 h-3.5" />
                        Resumo salvo no Diário
                      </span>
                      <button
                        type="button"
                        onClick={handleGenerateComicSummary}
                        disabled={summaryLoading}
                        className="text-[10px] text-zinc-400 hover:text-zinc-200 underline"
                      >
                        Regerar
                      </button>
                    </div>
                    <p className="text-xs text-zinc-200 leading-snug">
                      {comicSummary.synopsis}
                    </p>
                    {comicSummary.highlights.length > 0 && (
                      <ul className="text-[11px] text-zinc-300 list-disc pl-4 space-y-0.5">
                        {comicSummary.highlights.slice(0, 3).map((h, i) => (
                          <li key={i}>{h}</li>
                        ))}
                      </ul>
                    )}
                    {comicSummary.hook && (
                      <p className="text-[11px] text-emerald-300 italic">
                        Gancho: {comicSummary.hook}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-zinc-300">
                      Quer salvar um resumo IA desta HQ no seu Diário?
                    </span>
                    <button
                      type="button"
                      onClick={handleGenerateComicSummary}
                      disabled={summaryLoading}
                      className="flex items-center gap-1.5 px-3 h-8 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-[11px] font-bold shrink-0 disabled:opacity-50"
                    >
                      {summaryLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{summaryLoading ? "Gerando..." : "Resumo IA"}</span>
                    </button>
                  </div>
                )}
                {summaryError && (
                  <p className="text-[11px] text-red-400">{summaryError}</p>
                )}
              </div>

              {nextComic && onOpenNext ? (
                <>
                  <p className="text-sm text-zinc-200 leading-snug">
                    Próxima da sequência adicionada em{" "}
                    <strong className="text-white">Continuar lendo</strong>:
                    <span className="block font-semibold text-red-400 mt-0.5 truncate">
                      {nextComic.title}
                    </span>
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => onOpenNext(nextComic)}
                      className="flex-1 flex items-center justify-center gap-2 h-10 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold active:scale-95 transition"
                    >
                      <span>Ler próxima edição</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      onClick={onClose}
                      className="px-3 h-10 rounded-xl bg-zinc-800 text-zinc-200 text-xs font-medium"
                    >
                      Estante
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-zinc-300">
                    Você terminou esta HQ! Ela foi marcada como lida.
                  </p>
                  <button
                    onClick={onClose}
                    className="px-4 h-9 rounded-xl bg-red-600 text-white text-xs font-semibold shrink-0"
                  >
                    Voltar à estante
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Barra inferior (Navegação e Scrubber de páginas) */}
      {!loading && !error && numPages > 0 && (
        <footer
          className={`fixed bottom-0 left-0 right-0 z-30 px-3 pt-3 pb-4 bg-gradient-to-t from-black/95 via-black/85 to-transparent transition-all duration-200 ${
            showHud
              ? "opacity-100 translate-y-0"
              : "opacity-0 translate-y-full pointer-events-none"
          }`}
        >
          {/* Popover ARRASTÁVEL de Configurações do Modo (acionado pela engrenagem) */}
          {!zoomMode && modeSettingsOpen && (isGuidedMode || bookTappedBubble) && (
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                transform: `translate3d(calc(-50% + ${settingsPanelOffset.x}px), ${settingsPanelOffset.y}px, 0)`,
              }}
              className="fixed bottom-32 left-1/2 z-40 w-[calc(100vw-24px)] max-w-sm rounded-2xl bg-zinc-950/95 backdrop-blur-md border border-zinc-700/90 shadow-2xl p-3.5 space-y-3"
            >
              <div
                onPointerDown={handleSettingsDragDown}
                onPointerMove={handleSettingsDragMove}
                onPointerUp={handleSettingsDragUp}
                onPointerCancel={handleSettingsDragUp}
                onDoubleClick={() => setSettingsPanelOffset({ x: 0, y: 0 })}
                title="Arraste para mover para qualquer lado (duplo clique para centralizar)"
                className="flex items-center justify-between pb-1.5 border-b border-zinc-800 cursor-grab active:cursor-grabbing touch-none select-none"
              >
                <span className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
                  <GripHorizontal className="w-4 h-4 text-zinc-500" />
                  <Settings className="w-3.5 h-3.5 text-amber-400" />
                  Configurações do Modo
                  <span className="text-[10px] font-normal text-zinc-500 ml-0.5">
                    (arraste)
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setModeSettingsOpen(false)}
                  className="text-zinc-400 hover:text-white p-0.5"
                  aria-label="Fechar configurações do modo"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Idioma PT-BR (padrão ativado) */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-zinc-300">
                  Tradução automática
                </span>
                <button
                  type="button"
                  onClick={() => setTranslateToPt((prev) => !prev)}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-bold transition active:scale-95 ${
                    translateToPt
                      ? "bg-emerald-600 border-emerald-500 text-white"
                      : "bg-zinc-900 border-zinc-700 text-zinc-300"
                  }`}
                >
                  <Languages className="w-3.5 h-3.5" />
                  <span>{translateToPt ? "PT-BR (Ativo)" : "Original"}</span>
                </button>
              </div>

              {/* Estilo do balão: Texto IA vs Original */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-zinc-300">Exibição do balão</span>
                <button
                  type="button"
                  onClick={() => setCrispTextMode((v) => !v)}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-bold transition active:scale-95 ${
                    crispTextMode
                      ? "bg-amber-500 border-amber-400 text-zinc-950"
                      : "bg-zinc-900 border-zinc-700 text-zinc-200"
                  }`}
                >
                  <Type className="w-3.5 h-3.5" />
                  <span>{crispTextMode ? "Texto IA" : "Original"}</span>
                </button>
              </div>

              {/* Tamanho do balão (Modo Balões ou balão clicado no Modo Livro) */}
              {(readerMode === "bubble" || readerMode === "book") && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-zinc-300">
                    Tamanho do balão
                  </span>
                  <div className="inline-flex items-center rounded-full bg-zinc-900 border border-zinc-700 overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        setBubbleZoomFactor((z) =>
                          Math.max(0.6, +(z - 0.15).toFixed(2))
                        )
                      }
                      disabled={bubbleZoomFactor <= 0.6}
                      className="px-2.5 py-1 text-zinc-200 hover:bg-zinc-800 disabled:opacity-35 text-xs font-bold"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBubbleZoomFactor(1);
                        setPopoutOffset({ x: 0, y: 0 });
                      }}
                      className="px-2 py-1 text-[11px] font-semibold text-zinc-200 border-x border-zinc-700"
                      title="Resetar tamanho e posição"
                    >
                      {Math.round(bubbleZoomFactor * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setBubbleZoomFactor((z) =>
                          Math.min(1.45, +(z + 0.15).toFixed(2))
                        )
                      }
                      disabled={bubbleZoomFactor >= 1.45}
                      className="px-2.5 py-1 text-zinc-200 hover:bg-zinc-800 disabled:opacity-35 text-xs font-bold"
                    >
                      +
                    </button>
                  </div>
                </div>
              )}

              {/* Modo Quadros: sobrepor todos os balões IA no quadro */}
              {readerMode === "panel" && currentPage > 1 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-zinc-300">
                    Mostrar todos os balões no quadro
                  </span>
                  <button
                    type="button"
                    onClick={() => setPanelBubbleOverlay((v) => !v)}
                    className={`flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-bold transition active:scale-95 ${
                      panelBubbleOverlay
                        ? "bg-amber-500 border-amber-400 text-zinc-950"
                        : "bg-zinc-900 border-zinc-700 text-zinc-300"
                    }`}
                  >
                    <MessageSquareText className="w-3.5 h-3.5" />
                    <span>{panelBubbleOverlay ? "Ativado" : "Desativado"}</span>
                  </button>
                </div>
              )}

              {/* Editar Ordem dos Quadros ou Balões */}
              {isGuidedMode &&
                (readerMode === "panel"
                  ? panels.length > 0
                  : bubbles.length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setModeSettingsOpen(false);
                      setBubbleListOpen((v) => !v);
                    }}
                    className="w-full flex items-center justify-center gap-1.5 h-8 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-zinc-100 transition active:scale-95"
                  >
                    <ListOrdered className="w-3.5 h-3.5 text-red-400" />
                    <span>
                      {readerMode === "panel"
                        ? "Ver / Reordenar Quadros"
                        : "Ver / Reordenar Balões"}
                    </span>
                  </button>
                )}

              {/* Reordenar automaticamente apenas a página atual via IA + confirmação */}
              {isGuidedMode && currentPage > 1 && (
                <div className="space-y-1.5 pt-0.5">
                  {pendingReanalyzeConfirm?.pageNumber === currentPage ? (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/40 p-2.5 space-y-2">
                      <p className="text-[11px] font-semibold text-amber-200 leading-snug">
                        Nova ordem gerada pela IA! Confira na página atrás — ficou correta?
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleConfirmReanalyze}
                          className="flex-1 flex items-center justify-center gap-1 h-8 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition active:scale-95"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Confirmar</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleRevertReanalyze}
                          className="flex-1 flex items-center justify-center gap-1 h-8 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold transition active:scale-95"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Desfazer</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleReanalyzeCurrentPage}
                      disabled={reanalyzingPage}
                      className="w-full flex items-center justify-center gap-1.5 h-8 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-semibold transition active:scale-95 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          reanalyzingPage ? "animate-spin" : ""
                        }`}
                      />
                      <span>
                        {reanalyzingPage
                          ? "Reordenando página com IA..."
                          : "Reordenar página novamente (IA)"}
                      </span>
                    </button>
                  )}
                  {reanalyzeError && (
                    <p className="text-[11px] text-red-400">{reanalyzeError}</p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Barra flutuante de confirmação caso o usuário feche as janelas para ver a página inteira */}
          {!zoomMode &&
            isGuidedMode &&
            !modeSettingsOpen &&
            !bubbleListOpen &&
            pendingReanalyzeConfirm?.pageNumber === currentPage && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="max-w-md mx-auto mb-2.5 rounded-2xl bg-zinc-950/95 backdrop-blur-md border border-amber-500/50 shadow-2xl px-3 py-2 flex items-center justify-between gap-2"
              >
                <span className="text-[11px] font-semibold text-amber-200">
                  Nova ordem da pág. {currentPage} está correta?
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleConfirmReanalyze}
                    className="flex items-center gap-1 px-2.5 h-7 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold active:scale-95"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Sim</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRevertReanalyze}
                    className="flex items-center gap-1 px-2.5 h-7 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-semibold active:scale-95"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Desfazer</span>
                  </button>
                </div>
              </div>
            )}

          {/* Barra limpa no rodapé: apenas IA XX/XX • Página inteira • Engrenagem */}
          {!zoomMode && (isGuidedMode || bookTappedBubble) && (
            <div className="max-w-2xl mx-auto mb-2.5 flex items-center justify-center flex-wrap gap-1.5">
              {aiPreloadProgress.total > 0 && (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[10px] font-semibold backdrop-blur-md ${
                    aiPreloadProgress.done >= aiPreloadProgress.total
                      ? "bg-emerald-950/80 border-emerald-500/35 text-emerald-300"
                      : "bg-zinc-900/90 border-amber-500/30 text-amber-300"
                  }`}
                  title="Pré-análise inteligente de toda a HQ em segundo plano"
                >
                  <Sparkles
                    className={`w-3 h-3 ${
                      aiPreloadProgress.done < aiPreloadProgress.total
                        ? "animate-pulse"
                        : ""
                    }`}
                  />
                  <span>
                    IA {aiPreloadProgress.done}/{aiPreloadProgress.total}
                  </span>
                </span>
              )}

              {readerMode === "book" &&
                bookBubbleAiLoading &&
                bookTappedBubble &&
                !bookTappedBubble.bubble.text && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-zinc-900/90 border border-amber-500/35 text-[10px] font-semibold text-amber-300">
                    <Sparkles className="w-3 h-3 animate-pulse" />
                    <span>IA lendo...</span>
                  </span>
                )}

              {isGuidedMode &&
                (readerMode === "panel" || bubbles.length > 0) &&
                !aiAnalyzing && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setBubbleFocus(null);
                      setBubbleListOpen(false);
                      setModeSettingsOpen(false);
                      setBubbleFullPageView((v) => !v);
                    }}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition active:scale-95 ${
                      bubbleFullPageView
                        ? "bg-red-600 border-red-500 text-white"
                        : "bg-zinc-900/90 border-zinc-700 text-zinc-200"
                    }`}
                    title="Ver página inteira com numeração"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>
                      {bubbleFullPageView ? "Voltar" : "Página inteira"}
                    </span>
                  </button>
                )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setBubbleListOpen(false);
                  setModeSettingsOpen((v) => !v);
                }}
                className={`flex items-center justify-center w-8 h-7 rounded-full border transition active:scale-95 ${
                  modeSettingsOpen
                    ? "bg-amber-500 border-amber-400 text-zinc-950"
                    : "bg-zinc-900/90 border-zinc-700 text-zinc-200 hover:text-white"
                }`}
                title="Configurações do modo (PT-BR, Texto IA, Tamanho, Ordem)"
                aria-label="Configurações do modo"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>

              {readerMode === "book" && bookTappedBubble && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setModeSettingsOpen(false);
                    setBookTappedBubble(null);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-zinc-900/90 border border-zinc-700 text-[11px] font-semibold text-zinc-200 active:scale-95"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Fechar</span>
                </button>
              )}
            </div>
          )}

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
                <span>
                  {readerMode === "book"
                    ? "Arraste o canto ou toque nas bordas"
                    : readerMode === "panel"
                      ? `Quadro ${panelIndex + 1}/${panels.length} • Toque nas laterais ou deslize`
                      : readerMode === "bubble"
                        ? bubbles.length > 0
                          ? `Balão ${bubbleIndex + 1}/${bubbles.length} • Toque nas laterais ou deslize`
                          : "Página sem balões • Toque para avançar"
                        : "Role para baixo • Toque para ocultar"}
                </span>
                <button
                  onClick={() => setShowHud(false)}
                  className="text-zinc-300 underline underline-offset-2"
                >
                  Ocultar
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
