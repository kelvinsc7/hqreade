"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  BarChart3,
  BookMarked,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  Cloud,
  CloudOff,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  Heart,
  KeyRound,
  Library,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Star,
  Trash2,
  Upload,
  WifiOff,
  X,
} from "lucide-react";
import {
  cleanComicTitle,
  ComicRating,
  DEFAULT_FOLDER_ID,
  DEFAULT_SAGAS_SHEET_ID,
  detectComicFormat,
  DriveFolderResponse,
  DriveItem,
  extractDriveFolderId,
  extractGoogleSheetId,
  FavoriteItem,
  formatFileSize,
  NextComicRef,
  ReadingProgress,
} from "@/lib/drive";
import {
  CustomAiSaga,
  getComicRatings,
  getComicSummaries,
  getCustomAiSagas,
  getFavorites,
  getReadComicIds,
  getReadingProgressList,
  getSavedApiKey,
  getSavedGeminiKey,
  getSavedRootFolderId,
  getSavedSagasSheetId,
  getSavedSyncCode,
  markComicAsRead,
  removeComicRating,
  removeReadingProgress,
  saveApiKey,
  SavedComicSummary,
  saveGeminiKey,
  saveRootFolderId,
  saveSagasSheetId,
  saveSyncCode,
  syncWithCloudNow,
  toggleFavorite,
} from "@/lib/storage";
import {
  deleteOfflineComic,
  listOfflineComics,
  OfflineComicMeta,
  saveOfflineComic,
} from "@/lib/offlineCache";
import { fetchWithProgress } from "@/lib/comicArchive";
import { ComicBookReader, ComicSource } from "@/components/ComicBookReader";
import { SagasView } from "@/components/SagasView";
import { CatalogBrowser } from "@/components/CatalogBrowser";
import { ProfileStatsView } from "@/components/ProfileStatsView";
import type { CatalogFile, CatalogSeries, MatchedCatalogIssue } from "@/lib/catalog";
import type { SearchResultFolder } from "@/app/api/drive/search/route";

type ActiveTab = "library" | "sagas" | "favorites" | "search";

interface BreadcrumbItem {
  id: string;
  name: string;
}

interface ActiveComicState {
  source: ComicSource;
  initialPage: number;
  nextComic: NextComicRef | null;
}

const QUICK_SEARCH_TAGS = [
  "Vingadores",
  "Homem-Aranha",
  "Guerras Secretas",
  "Infinito",
  "X-Men",
  "Demolidor",
  "Thor",
  "Wolverine",
];

export function HqLibrary() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("library");
  const [libraryView, setLibraryView] = useState<"catalog" | "drive">("catalog");
  const [favoritesView, setFavoritesView] = useState<"favorites" | "stats">(
    "stats"
  );

  const [apiKey, setApiKey] = useState("");
  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [syncCode, setSyncCode] = useState("");
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);
  const [rootFolderId, setRootFolderId] = useState(DEFAULT_FOLDER_ID);
  const [sagasSheetId, setSagasSheetId] = useState(DEFAULT_SAGAS_SHEET_ID);
  const [currentFolderId, setCurrentFolderId] = useState(DEFAULT_FOLDER_ID);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([]);

  const [folderData, setFolderData] = useState<DriveFolderResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [folderFilter, setFolderFilter] = useState("");
  const [hideRead, setHideRead] = useState(false);

  const [progressList, setProgressList] = useState<ReadingProgress[]>([]);
  const [readIds, setReadIds] = useState<string[]>([]);
  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);
  const [ratings, setRatings] = useState<ComicRating[]>([]);
  const [summaries, setSummaries] = useState<SavedComicSummary[]>([]);
  const [customSagas, setCustomSagas] = useState<CustomAiSaga[]>([]);
  const [offlineComics, setOfflineComics] = useState<OfflineComicMeta[]>([]);
  const [downloadingMap, setDownloadingMap] = useState<Record<string, number>>(
    {}
  );

  // Busca global
  const [globalQuery, setGlobalQuery] = useState("");
  const [globalLoading, setGlobalLoading] = useState(false);
  const [globalResults, setGlobalResults] = useState<{
    folders: SearchResultFolder[];
    files: DriveItem[];
    totalIndexedFolders: number;
  } | null>(null);

  const [activeComic, setActiveComic] = useState<ActiveComicState | null>(null);

  // Modal de configurações
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftApiKey, setDraftApiKey] = useState("");
  const [draftGeminiKey, setDraftGeminiKey] = useState("");
  const [draftSyncCode, setDraftSyncCode] = useState("");
  const [draftFolderInput, setDraftFolderInput] = useState("");
  const [draftSagasInput, setDraftSagasInput] = useState("");
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const localBlobUrlRef = useRef<string | null>(null);

  const refreshLocalState = useCallback(async () => {
    setProgressList(getReadingProgressList());
    setReadIds(getReadComicIds());
    setFavorites(getFavorites());
    setRatings(getComicRatings());
    setSummaries(getComicSummaries());
    setCustomSagas(getCustomAiSagas());
    setOfflineComics(await listOfflineComics());
  }, []);

  const runCloudSync = useCallback(
    async (codeOverride?: string) => {
      const code = (codeOverride ?? getSavedSyncCode()).trim();
      if (code.length < 3) return;
      setSyncBusy(true);
      try {
        const res = await syncWithCloudNow(code);
        if (res.ok) {
          if (res.action === "pulled") {
            await refreshLocalState();
            setSyncFeedback("Sincronizado da nuvem ✓");
          } else if (res.action === "pushed") {
            setSyncFeedback("Salvo na nuvem ✓");
          } else {
            setSyncFeedback("Tudo atualizado ✓");
          }
        } else {
          setSyncFeedback(res.error || "Erro na sincronização.");
        }
      } finally {
        setSyncBusy(false);
      }
    },
    [refreshLocalState]
  );

  // Carregar preferências e dados locais + sincronizar automaticamente na nuvem
  useEffect(() => {
    const savedKey = getSavedApiKey();
    const savedGemini = getSavedGeminiKey();
    const savedSync = getSavedSyncCode();
    const savedRoot = getSavedRootFolderId();
    const savedSagas = getSavedSagasSheetId();

    setApiKey(savedKey);
    setDraftApiKey(savedKey);
    setGeminiApiKey(savedGemini);
    setDraftGeminiKey(savedGemini);
    setSyncCode(savedSync);
    setDraftSyncCode(savedSync);
    setRootFolderId(savedRoot);
    setCurrentFolderId(savedRoot);
    setDraftFolderInput(savedRoot);
    setSagasSheetId(savedSagas);
    setDraftSagasInput(savedSagas);
    refreshLocalState();

    if (savedSync.length >= 3) {
      runCloudSync(savedSync);
    }
  }, [refreshLocalState, runCloudSync]);

  // Ressincronizar automaticamente ao voltar para a aba (PC ↔ Celular)
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        const code = getSavedSyncCode();
        if (code.length >= 3) runCloudSync(code);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [runCloudSync]);

  // Buscar conteúdo da pasta atual no Google Drive
  const fetchFolder = useCallback(
    async (targetFolderId: string, keyOverride?: string) => {
      setLoading(true);
      setErrorCode(null);
      setErrorMsg(null);

      const effectiveKey = keyOverride !== undefined ? keyOverride : apiKey;

      try {
        const headers: HeadersInit = {};
        if (effectiveKey) {
          headers["x-drive-api-key"] = effectiveKey;
        }

        const res = await fetch(
          `/api/drive/folder?folderId=${encodeURIComponent(targetFolderId)}`,
          { headers }
        );
        const data = await res.json();

        if (!res.ok) {
          setFolderData(null);
          setErrorCode(data.code || "ERROR");
          setErrorMsg(data.error || "Não foi possível carregar a pasta.");
          return;
        }

        setFolderData(data as DriveFolderResponse);
        setBreadcrumbs((prev) => {
          const existingIdx = prev.findIndex((b) => b.id === data.folder.id);
          if (existingIdx >= 0) {
            return prev.slice(0, existingIdx + 1);
          }
          if (targetFolderId === rootFolderId) {
            return [{ id: data.folder.id, name: data.folder.name }];
          }
          return [...prev, { id: data.folder.id, name: data.folder.name }];
        });
      } catch {
        setFolderData(null);
        setErrorCode("NETWORK_ERROR");
        setErrorMsg("Erro de rede ao tentar conectar com o servidor.");
      } finally {
        setLoading(false);
      }
    },
    [apiKey, rootFolderId]
  );

  useEffect(() => {
    fetchFolder(currentFolderId);
  }, [currentFolderId, fetchFolder]);

  // Busca global no Drive
  const runGlobalSearch = useCallback(
    async (q: string) => {
      setGlobalLoading(true);
      try {
        const headers: HeadersInit = {};
        if (apiKey) headers["x-drive-api-key"] = apiKey;

        const res = await fetch(
          `/api/drive/search?q=${encodeURIComponent(q)}&rootFolderId=${encodeURIComponent(rootFolderId)}`,
          { headers }
        );
        if (res.ok) {
          const json = await res.json();
          setGlobalResults({
            folders: json.folders || [],
            files: json.files || [],
            totalIndexedFolders: json.totalIndexedFolders || 0,
          });
        }
      } catch {
        // Ignore network errors
      } finally {
        setGlobalLoading(false);
      }
    },
    [apiKey, rootFolderId]
  );

  useEffect(() => {
    if (activeTab !== "search") return;
    const timer = setTimeout(() => {
      runGlobalSearch(globalQuery);
    }, 280);
    return () => clearTimeout(timer);
  }, [activeTab, globalQuery, runGlobalSearch]);

  useEffect(() => {
    return () => {
      if (localBlobUrlRef.current) {
        URL.revokeObjectURL(localBlobUrlRef.current);
      }
    };
  }, []);

  const progressMap = useMemo(() => {
    const map = new Map<string, ReadingProgress>();
    for (const p of progressList) map.set(p.id, p);
    return map;
  }, [progressList]);

  const readIdSet = useMemo(() => new Set(readIds), [readIds]);
  const favoriteIdSet = useMemo(
    () => new Set(favorites.map((f) => f.id)),
    [favorites]
  );
  const ratingsMap = useMemo(() => {
    const map = new Map<string, ComicRating>();
    for (const r of ratings) map.set(r.id, r);
    return map;
  }, [ratings]);
  const offlineIdSet = useMemo(
    () => new Set(offlineComics.map((o) => o.id)),
    [offlineComics]
  );

  const filteredFolders = useMemo(() => {
    if (!folderData) return [];
    const q = folderFilter.trim().toLowerCase();
    if (!q) return folderData.folders;
    return folderData.folders.filter((f) => f.name.toLowerCase().includes(q));
  }, [folderData, folderFilter]);

  const filteredFiles = useMemo(() => {
    if (!folderData) return [];
    const q = folderFilter.trim().toLowerCase();
    return folderData.files.filter((f) => {
      if (hideRead && readIdSet.has(f.id)) return false;
      if (!q) return true;
      return f.name.toLowerCase().includes(q);
    });
  }, [folderData, folderFilter, hideRead, readIdSet]);

  // Calcular próxima HQ da mesma pasta para o auto-próximo
  const buildNextComicRef = useCallback(
    (currentId: string, list: DriveItem[], folderId?: string, folderName?: string): NextComicRef | null => {
      const idx = list.findIndex((item) => item.id === currentId);
      if (idx < 0 || idx + 1 >= list.length) return null;
      const next = list[idx + 1];
      const parsedSize = next.size ? Number(next.size) : undefined;
      return {
        id: next.id,
        title: cleanComicTitle(next.name),
        format:
          next.format || detectComicFormat(next.name, next.mimeType) || "pdf",
        fileSize:
          parsedSize && Number.isFinite(parsedSize) ? parsedSize : undefined,
        hasThumbnail: next.hasThumbnail,
        folderId,
        folderName,
      };
    },
    []
  );

  // Descobrir próxima HQ mesmo quando aberto de "Continuar lendo" ou "Favoritos"
  const resolveNextComicAsync = useCallback(
    async (comicId: string, folderId?: string): Promise<NextComicRef | null> => {
      if (folderData && folderData.folder.id === folderId) {
        return buildNextComicRef(
          comicId,
          folderData.files,
          folderData.folder.id,
          folderData.folder.name
        );
      }
      if (!folderId) return null;
      try {
        const headers: HeadersInit = {};
        if (apiKey) headers["x-drive-api-key"] = apiKey;
        const res = await fetch(
          `/api/drive/folder?folderId=${encodeURIComponent(folderId)}`,
          { headers }
        );
        if (!res.ok) return null;
        const data = (await res.json()) as DriveFolderResponse;
        return buildNextComicRef(
          comicId,
          data.files,
          data.folder.id,
          data.folder.name
        );
      } catch {
        return null;
      }
    },
    [folderData, apiKey, buildNextComicRef]
  );

  const openDriveComic = (item: DriveItem, listContext?: DriveItem[]) => {
    const saved = progressMap.get(item.id);
    const format =
      item.format || detectComicFormat(item.name, item.mimeType) || "pdf";
    const parsedSize = item.size ? Number(item.size) : undefined;
    const filesForSeq = listContext || folderData?.files || [];
    const nextComic = buildNextComicRef(
      item.id,
      filesForSeq,
      folderData?.folder.id || currentFolderId,
      folderData?.folder.name
    );

    setActiveComic({
      source: {
        type: "drive",
        id: item.id,
        title: cleanComicTitle(item.name),
        format,
        fileSize:
          parsedSize && Number.isFinite(parsedSize) ? parsedSize : undefined,
        apiKey: apiKey || undefined,
        hasThumbnail: item.hasThumbnail,
        folderId: folderData?.folder.id || currentFolderId,
        folderName: folderData?.folder.name,
      },
      initialPage: saved?.currentPage || 1,
      nextComic,
    });
  };

  const openFromNextRef = async (next: NextComicRef) => {
    const following = await resolveNextComicAsync(next.id, next.folderId);
    setActiveComic({
      source: {
        type: "drive",
        id: next.id,
        title: next.title,
        format: next.format,
        fileSize: next.fileSize,
        apiKey: apiKey || undefined,
        hasThumbnail: next.hasThumbnail,
        folderId: next.folderId,
        folderName: next.folderName,
      },
      initialPage: 1,
      nextComic: following,
    });
  };

  const openFromProgress = async (entry: ReadingProgress) => {
    if (entry.source === "local") return;
    const nextComic = await resolveNextComicAsync(entry.id, entry.folderId);
    setActiveComic({
      source: {
        type: "drive",
        id: entry.id,
        title: entry.title,
        format: entry.format || "pdf",
        fileSize: entry.fileSize,
        apiKey: apiKey || undefined,
        hasThumbnail: entry.hasThumbnail,
        folderId: entry.folderId,
        folderName: entry.folderName,
      },
      initialPage: entry.currentPage || 1,
      nextComic,
    });
  };

  const openFromFavoriteFile = async (fav: FavoriteItem) => {
    const saved = progressMap.get(fav.id);
    const parsedSize = fav.size ? Number(fav.size) : undefined;
    const nextComic = await resolveNextComicAsync(fav.id, fav.folderId);
    setActiveComic({
      source: {
        type: "drive",
        id: fav.id,
        title: cleanComicTitle(fav.name),
        format: fav.format || "pdf",
        fileSize:
          parsedSize && Number.isFinite(parsedSize) ? parsedSize : undefined,
        apiKey: apiKey || undefined,
        hasThumbnail: fav.hasThumbnail,
        folderId: fav.folderId,
      },
      initialPage: saved?.currentPage || 1,
      nextComic,
    });
  };

  const openFromOffline = async (meta: OfflineComicMeta) => {
    const saved = progressMap.get(meta.id);
    const nextComic = await resolveNextComicAsync(meta.id, meta.folderId);
    setActiveComic({
      source: {
        type: "drive",
        id: meta.id,
        title: meta.title,
        format: meta.format,
        fileSize: meta.size,
        apiKey: apiKey || undefined,
        hasThumbnail: meta.hasThumbnail,
        folderId: meta.folderId,
      },
      initialPage: saved?.currentPage || 1,
      nextComic,
    });
  };

  const handleDownloadOffline = async (
    e: React.MouseEvent,
    item: DriveItem
  ) => {
    e.stopPropagation();
    if (offlineIdSet.has(item.id)) {
      await deleteOfflineComic(item.id);
      setOfflineComics(await listOfflineComics());
      return;
    }
    if (downloadingMap[item.id] !== undefined) return;

    const format =
      item.format || detectComicFormat(item.name, item.mimeType) || "pdf";

    setDownloadingMap((prev) => ({ ...prev, [item.id]: 1 }));

    try {
      const headers: HeadersInit = {};
      if (apiKey) headers["x-drive-api-key"] = apiKey;

      const buffer = await fetchWithProgress(
        `/api/drive/file/${encodeURIComponent(item.id)}`,
        headers,
        (pct) => {
          setDownloadingMap((prev) => ({
            ...prev,
            [item.id]: pct ?? 50,
          }));
        }
      );

      const blob = new Blob([buffer], {
        type: format === "pdf" ? "application/pdf" : "application/octet-stream",
      });

      await saveOfflineComic({
        id: item.id,
        title: cleanComicTitle(item.name),
        format,
        size: blob.size,
        savedAt: Date.now(),
        hasThumbnail: item.hasThumbnail,
        folderId: folderData?.folder.id || currentFolderId,
        blob,
      });

      setOfflineComics(await listOfflineComics());
    } catch (err) {
      console.error("Erro ao baixar HQ offline:", err);
      alert("Não foi possível salvar esta HQ para leitura offline.");
    } finally {
      setDownloadingMap((prev) => {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
    }
  };

  const handleLocalFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const format = detectComicFormat(file.name, file.type) || "pdf";

    if (localBlobUrlRef.current) {
      URL.revokeObjectURL(localBlobUrlRef.current);
    }

    const url = URL.createObjectURL(file);
    localBlobUrlRef.current = url;
    const localId = `local:${file.name}:${file.size}`;
    const saved = progressMap.get(localId);

    setActiveComic({
      source: {
        type: "local",
        id: localId,
        title: cleanComicTitle(file.name),
        format,
        fileUrl: url,
      },
      initialPage: saved?.currentPage || 1,
      nextComic: null,
    });

    e.target.value = "";
  };

  const handleCloseReader = () => {
    setActiveComic(null);
    refreshLocalState();
  };

  const handleJumpToFolder = (folderId: string, folderName?: string) => {
    setActiveTab("library");
    setLibraryView("drive");
    setFolderFilter("");
    if (folderId === rootFolderId) {
      setBreadcrumbs([]);
    } else if (folderName) {
      setBreadcrumbs([
        { id: rootFolderId, name: "Início" },
        { id: folderId, name: folderName },
      ]);
    }
    setCurrentFolderId(folderId);
  };

  const handleOpenCatalogFile = (
    file: CatalogFile,
    series: CatalogSeries,
    nextComic: NextComicRef | null
  ) => {
    const saved = progressMap.get(file.id);
    setActiveComic({
      source: {
        type: "drive",
        id: file.id,
        title: `${series.title} — ${cleanComicTitle(file.n)}`,
        format: file.f,
        fileSize: file.s || undefined,
        apiKey: apiKey || undefined,
        hasThumbnail: Boolean(file.t),
        folderId: series.id,
        folderName: series.title,
      },
      initialPage: saved?.currentPage || 1,
      nextComic,
    });
  };

  const handleOpenSagaIssue = (
    matched: MatchedCatalogIssue,
    displayTitle: string,
    nextInSaga: NextComicRef | null
  ) => {
    const saved = progressMap.get(matched.file.id);
    setActiveComic({
      source: {
        type: "drive",
        id: matched.file.id,
        title: displayTitle,
        format: matched.file.f,
        fileSize: matched.file.s || undefined,
        apiKey: apiKey || undefined,
        hasThumbnail: Boolean(matched.file.t),
        folderId: matched.series.id,
        folderName: matched.series.title,
      },
      initialPage: saved?.currentPage || 1,
      nextComic: nextInSaga,
    });
  };

  const handleSearchFromSagas = (query: string) => {
    setGlobalQuery(query);
    setActiveTab("search");
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsError(null);

    if (draftFolderInput.trim() && !extractDriveFolderId(draftFolderInput)) {
      setSettingsError(
        "Link ou ID de pasta do Google Drive inválido. Cole a URL completa da pasta."
      );
      return;
    }
    if (draftSagasInput.trim() && !extractGoogleSheetId(draftSagasInput)) {
      setSettingsError(
        "Link ou ID de planilha de Sagas inválido. Cole a URL do Google Sheets."
      );
      return;
    }

    const parsedFolder =
      extractDriveFolderId(draftFolderInput) || DEFAULT_FOLDER_ID;
    const parsedSheet =
      extractGoogleSheetId(draftSagasInput) || DEFAULT_SAGAS_SHEET_ID;
    const cleanedKey = draftApiKey.trim();
    const cleanedGemini = draftGeminiKey.trim();
    const cleanedSync = draftSyncCode.trim();

    saveApiKey(cleanedKey);
    saveGeminiKey(cleanedGemini);
    saveSyncCode(cleanedSync);
    saveRootFolderId(parsedFolder);
    saveSagasSheetId(parsedSheet);

    setApiKey(cleanedKey);
    setGeminiApiKey(cleanedGemini);
    setSyncCode(cleanedSync);
    setRootFolderId(parsedFolder);
    setSagasSheetId(parsedSheet);
    setBreadcrumbs([]);
    setCurrentFolderId(parsedFolder);
    setSettingsOpen(false);
    fetchFolder(parsedFolder, cleanedKey);
    if (cleanedSync.length >= 3) {
      runCloudSync(cleanedSync);
    }
  };

  const driveProgressList = progressList.filter(
    (p) => p.source !== "local" && !p.completed
  );
  const favoriteFolders = favorites.filter((f) => f.type === "folder");
  const favoriteFiles = favorites.filter((f) => f.type === "file");
  const totalOfflineBytes = offlineComics.reduce((acc, c) => acc + c.size, 0);

  const getThumbUrl = (fileId: string) => {
    const params = apiKey ? `?apiKey=${encodeURIComponent(apiKey)}` : "";
    return `/api/drive/thumbnail/${encodeURIComponent(fileId)}${params}`;
  };

  const navItems: {
    id: ActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: "library", label: "Estante", icon: Library },
    { id: "sagas", label: "Sagas", icon: BookMarked },
    {
      id: "favorites",
      label: "Favoritos",
      icon: Heart,
      badge: favorites.length + offlineComics.length || undefined,
    },
    { id: "search", label: "Buscar", icon: Search },
  ];

  return (
    <div className="min-h-dvh bg-[#09090b] text-zinc-100 flex flex-col">
      {/* Input oculto para abrir HQ local (PDF, CBR ou CBZ) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf,.cbr,.cbz"
        onChange={handleLocalFileChange}
        className="hidden"
      />

      {/* Leitor em tela cheia */}
      {activeComic && (
        <ComicBookReader
          source={activeComic.source}
          initialPage={activeComic.initialPage}
          nextComic={activeComic.nextComic}
          geminiApiKey={geminiApiKey || undefined}
          onOpenNext={openFromNextRef}
          onClose={handleCloseReader}
        />
      )}

      {/* Header fixo */}
      <header className="sticky top-0 z-20 bg-[#09090b]/90 backdrop-blur-md border-b border-zinc-800/80">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <button
            onClick={() => {
              setActiveTab("library");
              setLibraryView("catalog");
              setBreadcrumbs([]);
              setCurrentFolderId(rootFolderId);
              setFolderFilter("");
            }}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="w-9 h-9 rounded-xl bg-red-600 flex items-center justify-center shadow-lg shadow-red-600/25">
              <BookOpen className="w-5 h-5 text-white" />
            </div>
            <div>
              <span className="text-base font-extrabold tracking-tight text-white block leading-none">
                HQ<span className="text-red-500">Read</span>
              </span>
              <span className="text-[11px] text-zinc-400">
                Leitor de Quadrinhos
              </span>
            </div>
          </button>

          {/* Navegação Desktop */}
          <nav className="hidden md:flex items-center gap-1 bg-zinc-900/90 border border-zinc-800 p-1 rounded-xl">
            {navItems.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-1.5 px-3.5 h-8 rounded-lg text-xs font-semibold transition ${
                    active
                      ? "bg-red-600 text-white shadow"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                  {tab.badge && !active && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-zinc-800 text-[10px] text-zinc-300">
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 px-3 h-9 rounded-lg bg-zinc-900 border border-zinc-700/80 text-xs font-medium text-zinc-100 hover:bg-zinc-800 active:scale-95 transition"
              title="Abrir uma HQ (PDF, CBR ou CBZ) salva no seu aparelho"
            >
              <Upload className="w-4 h-4 text-red-500" />
              <span>Abrir HQ</span>
            </button>

            <button
              onClick={() => {
                if (syncCode.length >= 3) {
                  runCloudSync(syncCode);
                } else {
                  setDraftApiKey(apiKey);
                  setDraftGeminiKey(geminiApiKey);
                  setDraftSyncCode(syncCode);
                  setDraftFolderInput(rootFolderId);
                  setDraftSagasInput(sagasSheetId);
                  setSettingsError(null);
                  setSettingsOpen(true);
                }
              }}
              className={`flex items-center justify-center w-9 h-9 rounded-lg border active:scale-95 transition ${
                syncCode.length >= 3
                  ? "bg-emerald-950/70 border-emerald-500/40 text-emerald-400 hover:bg-emerald-900/50"
                  : "bg-zinc-900 border-zinc-700/80 text-zinc-400 hover:text-zinc-200"
              }`}
              aria-label="Sincronização na nuvem"
              title={
                syncCode.length >= 3
                  ? `Sincronização ativa (${syncFeedback || "clique para sincronizar agora"})`
                  : "Configurar sincronização na nuvem (PC ↔ Celular)"
              }
            >
              {syncBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : syncCode.length >= 3 ? (
                <Cloud className="w-4 h-4" />
              ) : (
                <CloudOff className="w-4 h-4" />
              )}
            </button>

            <button
              onClick={() => {
                setDraftApiKey(apiKey);
                setDraftGeminiKey(geminiApiKey);
                setDraftSyncCode(syncCode);
                setDraftFolderInput(rootFolderId);
                setDraftSagasInput(sagasSheetId);
                setSettingsError(null);
                setSettingsOpen(true);
              }}
              className="flex items-center justify-center w-9 h-9 rounded-lg bg-zinc-900 border border-zinc-700/80 text-zinc-200 hover:bg-zinc-800 active:scale-95 transition"
              aria-label="Configurações"
              title="Configurações"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Conteúdo Principal */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-5 pb-24 md:pb-12">
        {/* ==================== ABA 1: ESTANTE ==================== */}
        {activeTab === "library" && (
          <div className="space-y-7">
            {/* Continuar Lendo + Próximas da sequência */}
            {driveProgressList.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-400">
                    Continuar lendo
                  </h2>
                </div>

                <div className="flex gap-3 overflow-x-auto pb-2 -mx-4 px-4 snap-x">
                  {driveProgressList.map((item) => {
                    const pct =
                      item.totalPages > 0
                        ? Math.round((item.currentPage / item.totalPages) * 100)
                        : 0;
                    return (
                      <div
                        key={item.id}
                        className="relative group shrink-0 w-32 sm:w-36 snap-start"
                      >
                        <button
                          onClick={() => openFromProgress(item)}
                          className="w-full text-left block active:scale-[0.98] transition"
                        >
                          <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 shadow-md">
                            {item.hasThumbnail ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={getThumbUrl(item.id)}
                                alt={item.title}
                                loading="lazy"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center bg-gradient-to-br from-zinc-800 to-zinc-950">
                                <BookOpen className="w-7 h-7 text-red-500/80 mb-2" />
                                <span className="text-[11px] font-medium text-zinc-300 line-clamp-3">
                                  {item.title}
                                </span>
                              </div>
                            )}

                            {item.upNextFrom && (
                              <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-red-600 text-[9px] font-bold uppercase tracking-wide text-white shadow flex items-center gap-0.5">
                                <Sparkles className="w-2.5 h-2.5" />
                                Próxima
                              </span>
                            )}

                            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/65 to-transparent p-2 pt-6">
                              <span className="text-[10px] font-semibold text-zinc-200 block mb-1">
                                {item.totalPages > 0
                                  ? `Pág. ${item.currentPage}/${item.totalPages}`
                                  : "Começar leitura"}
                              </span>
                              <div className="w-full h-1 bg-zinc-700/80 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-red-600 rounded-full"
                                  style={{
                                    width: `${item.totalPages > 0 ? pct : 8}%`,
                                  }}
                                />
                              </div>
                            </div>
                          </div>
                          <p className="mt-1.5 text-xs font-medium text-zinc-200 line-clamp-2 leading-snug">
                            {item.title}
                          </p>
                        </button>

                        <button
                          onClick={() => {
                            removeReadingProgress(item.id);
                            setProgressList(getReadingProgressList());
                          }}
                          className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/75 text-zinc-300 hover:text-white flex items-center justify-center opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition"
                          aria-label="Remover do histórico"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Seletor: Catálogo Organizado vs Pastas do Drive */}
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex p-1 rounded-xl bg-zinc-900 border border-zinc-800">
                <button
                  onClick={() => setLibraryView("catalog")}
                  className={`px-3.5 h-8 rounded-lg text-xs font-semibold transition ${
                    libraryView === "catalog"
                      ? "bg-red-600 text-white shadow"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  Catálogo por Eras
                </button>
                <button
                  onClick={() => setLibraryView("drive")}
                  className={`px-3.5 h-8 rounded-lg text-xs font-semibold transition ${
                    libraryView === "drive"
                      ? "bg-red-600 text-white shadow"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  Pastas do Drive
                </button>
              </div>
            </div>

            {libraryView === "catalog" && (
              <CatalogBrowser
                apiKey={apiKey || undefined}
                readIdSet={readIdSet}
                favoriteIdSet={favoriteIdSet}
                ratingsMap={ratingsMap}
                onToggleFavoriteFolder={(id, name) =>
                  setFavorites(toggleFavorite({ id, name, type: "folder" }))
                }
                onToggleFavoriteFile={(file, series) =>
                  setFavorites(
                    toggleFavorite({
                      id: file.id,
                      name: `${series.title} — ${file.n}`,
                      type: "file",
                      format: file.f,
                      size: file.s ? String(file.s) : undefined,
                      hasThumbnail: Boolean(file.t),
                      folderId: series.id,
                    })
                  )
                }
                onToggleRead={(fileId, currentlyRead) =>
                  setReadIds(markComicAsRead(fileId, !currentlyRead))
                }
                onOpenCatalogFile={handleOpenCatalogFile}
              />
            )}

            {/* Breadcrumbs + Filtro + Ocultar Lidos (Modo Pastas do Drive) */}
            {libraryView === "drive" && (
              <>
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <nav
                  aria-label="Navegação de pastas"
                  className="flex items-center flex-wrap gap-1 text-sm"
                >
                  {breadcrumbs.length === 0 ? (
                    <span className="font-semibold text-white flex items-center gap-1.5">
                      <FolderOpen className="w-4 h-4 text-red-500" />
                      Biblioteca Google Drive
                    </span>
                  ) : (
                    breadcrumbs.map((crumb, idx) => {
                      const isLast = idx === breadcrumbs.length - 1;
                      return (
                        <React.Fragment key={crumb.id}>
                          {idx > 0 && (
                            <ChevronRight className="w-4 h-4 text-zinc-600 shrink-0" />
                          )}
                          <button
                            onClick={() => {
                              if (!isLast) {
                                setCurrentFolderId(crumb.id);
                                setFolderFilter("");
                              }
                            }}
                            className={`truncate max-w-[180px] sm:max-w-xs ${
                              isLast
                                ? "font-bold text-white cursor-default"
                                : "text-zinc-400 hover:text-white transition"
                            }`}
                          >
                            {crumb.name}
                          </button>
                        </React.Fragment>
                      );
                    })
                  )}
                </nav>

                <div className="flex items-center gap-3">
                  {folderData && folderData.files.length > 0 && (
                    <button
                      onClick={() => setHideRead((h) => !h)}
                      className={`inline-flex items-center gap-1 text-xs px-2.5 h-7 rounded-full border transition ${
                        hideRead
                          ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                          : "bg-zinc-900 border-zinc-800 text-zinc-400"
                      }`}
                    >
                      {hideRead ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                      <span>Ocultar lidos</span>
                    </button>
                  )}

                  <button
                    onClick={() => fetchFolder(currentFolderId)}
                    disabled={loading}
                    className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition disabled:opacity-40"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
                    />
                    <span className="hidden sm:inline">Atualizar</span>
                  </button>
                </div>
              </div>

              {folderData &&
                (folderData.folders.length > 0 ||
                  folderData.files.length > 0) && (
                  <div className="relative">
                    <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={folderFilter}
                      onChange={(e) => setFolderFilter(e.target.value)}
                      placeholder="Filtrar pastas ou HQs nesta pasta..."
                      className="w-full h-10 pl-10 pr-9 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-red-500/70 transition"
                    />
                    {folderFilter && (
                      <button
                        onClick={() => setFolderFilter("")}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                        aria-label="Limpar filtro"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )}
            </section>

            {/* Carregando */}
            {loading && (
              <div className="py-20 flex flex-col items-center justify-center gap-3 text-zinc-400">
                <Loader2 className="w-8 h-8 text-red-500 animate-spin" />
                <p className="text-sm">Carregando estante do Google Drive...</p>
              </div>
            )}

            {/* Falta API Key */}
            {!loading && errorCode === "MISSING_API_KEY" && (
              <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-6 sm:p-8 max-w-2xl mx-auto space-y-5">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-xl bg-red-600/15 border border-red-500/30 flex items-center justify-center shrink-0">
                    <KeyRound className="w-5 h-5 text-red-500" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-lg font-bold text-white">
                      Conecte a pasta de HQs do Google Drive
                    </h2>
                    <p className="text-sm text-zinc-400 leading-relaxed">
                      Para o app listar as subpastas e abrir os PDFs/CBRs direto
                      do Drive compartilhado, informe sua{" "}
                      <strong className="text-zinc-200">
                        API Key gratuita do Google Cloud
                      </strong>
                      .
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-3">
                  <button
                    onClick={() => setSettingsOpen(true)}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold active:scale-95 transition"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>Inserir API Key agora</span>
                  </button>

                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-sm font-medium active:scale-95 transition"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Testar com arquivo local</span>
                  </button>
                </div>
              </div>
            )}

            {/* Outro erro */}
            {!loading && errorMsg && errorCode !== "MISSING_API_KEY" && (
              <div className="rounded-2xl bg-red-950/30 border border-red-900/60 p-5 max-w-2xl mx-auto flex flex-col sm:flex-row items-start gap-3">
                <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                <div className="space-y-2 flex-1">
                  <p className="text-sm font-medium text-red-200">{errorMsg}</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => setSettingsOpen(true)}
                      className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs font-medium text-zinc-100"
                    >
                      Verificar API Key / Pasta
                    </button>
                    <button
                      onClick={() => fetchFolder(currentFolderId)}
                      className="px-3 py-1.5 rounded-lg bg-red-600 text-xs font-medium text-white"
                    >
                      Tentar novamente
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Conteúdo da Pasta */}
            {!loading && folderData && (
              <div className="space-y-8">
                {/* Subpastas */}
                {filteredFolders.length > 0 && (
                  <section className="space-y-3">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                      Pastas ({filteredFolders.length})
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                      {filteredFolders.map((folder) => {
                        const isFav = favoriteIdSet.has(folder.id);
                        return (
                          <div
                            key={folder.id}
                            className="flex items-center gap-2 p-2.5 pl-3.5 rounded-xl bg-zinc-900/90 border border-zinc-800/90 hover:border-zinc-700 hover:bg-zinc-800/70 transition"
                          >
                            <button
                              onClick={() => {
                                setCurrentFolderId(folder.id);
                                setFolderFilter("");
                              }}
                              className="flex items-center gap-3 flex-1 min-w-0 text-left active:scale-[0.99]"
                            >
                              <div className="w-10 h-10 rounded-lg bg-red-600/15 text-red-500 flex items-center justify-center shrink-0">
                                <Folder className="w-5 h-5" />
                              </div>
                              <span className="text-sm font-medium text-zinc-100 line-clamp-2 flex-1">
                                {folder.name}
                              </span>
                            </button>

                            <button
                              onClick={() =>
                                setFavorites(
                                  toggleFavorite({
                                    id: folder.id,
                                    name: folder.name,
                                    type: "folder",
                                  })
                                )
                              }
                              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition active:scale-90 ${
                                isFav
                                  ? "text-red-500 bg-red-500/10"
                                  : "text-zinc-500 hover:text-zinc-200"
                              }`}
                              aria-label={
                                isFav
                                  ? "Remover pasta dos favoritos"
                                  : "Favoritar pasta"
                              }
                            >
                              <Heart
                                className={`w-4 h-4 ${isFav ? "fill-red-500" : ""}`}
                              />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* HQs (PDF / CBR / CBZ) */}
                {filteredFiles.length > 0 && (
                  <section className="space-y-3">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                      HQs — PDF / CBR / CBZ ({filteredFiles.length})
                    </h2>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 sm:gap-4">
                      {filteredFiles.map((file) => {
                        const title = cleanComicTitle(file.name);
                        const format =
                          file.format ||
                          detectComicFormat(file.name, file.mimeType) ||
                          "pdf";
                        const saved = progressMap.get(file.id);
                        const isRead = readIdSet.has(file.id);
                        const isFav = favoriteIdSet.has(file.id);
                        const isOffline = offlineIdSet.has(file.id);
                        const dlPct = downloadingMap[file.id];
                        const pct =
                          saved && saved.totalPages > 0
                            ? Math.round(
                                (saved.currentPage / saved.totalPages) * 100
                              )
                            : 0;

                        return (
                          <div key={file.id} className="group flex flex-col">
                            <div
                              onClick={() => openDriveComic(file)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  openDriveComic(file);
                                }
                              }}
                              className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 group-hover:border-red-500/60 shadow-lg transition cursor-pointer active:scale-[0.98]"
                            >
                              {file.hasThumbnail ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={getThumbUrl(file.id)}
                                  alt={title}
                                  loading="lazy"
                                  className="w-full h-full object-cover group-hover:scale-[1.03] transition duration-300"
                                />
                              ) : (
                                <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-zinc-800 via-zinc-900 to-black">
                                  <BookOpen className="w-8 h-8 text-red-500/80 mb-2" />
                                  <span className="text-xs font-semibold text-zinc-300 line-clamp-4">
                                    {title}
                                  </span>
                                </div>
                              )}

                              {/* Badges superiores */}
                              <div className="absolute top-2 left-2 flex flex-col gap-1">
                                <span className="px-1.5 py-0.5 rounded-md bg-red-600/90 text-[10px] font-bold uppercase tracking-wide text-white shadow w-fit">
                                  {format.toUpperCase()}
                                </span>
                                {isRead && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-600/95 text-[10px] font-bold text-white shadow w-fit">
                                    <Check className="w-3 h-3" />
                                    Lido
                                  </span>
                                )}
                                {ratingsMap.get(file.id) && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-500/95 text-[10px] font-extrabold text-zinc-950 shadow w-fit">
                                    <Star className="w-2.5 h-2.5 fill-zinc-950" />
                                    {ratingsMap.get(file.id)!.score}
                                  </span>
                                )}
                              </div>

                              {/* Ações rápidas (Favorito + Offline) */}
                              <div className="absolute top-2 right-2 flex flex-col gap-1.5">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setFavorites(
                                      toggleFavorite({
                                        id: file.id,
                                        name: file.name,
                                        type: "file",
                                        format,
                                        size: file.size,
                                        hasThumbnail: file.hasThumbnail,
                                        folderId:
                                          folderData.folder.id || currentFolderId,
                                      })
                                    );
                                  }}
                                  className={`w-7 h-7 rounded-full backdrop-blur-sm flex items-center justify-center transition active:scale-90 ${
                                    isFav
                                      ? "bg-red-600 text-white"
                                      : "bg-black/65 text-zinc-200 hover:bg-black/85"
                                  }`}
                                  aria-label="Favoritar HQ"
                                >
                                  <Heart
                                    className={`w-3.5 h-3.5 ${isFav ? "fill-white" : ""}`}
                                  />
                                </button>

                                <button
                                  onClick={(e) => handleDownloadOffline(e, file)}
                                  className={`w-7 h-7 rounded-full backdrop-blur-sm flex items-center justify-center transition active:scale-90 ${
                                    isOffline
                                      ? "bg-emerald-600 text-white"
                                      : "bg-black/65 text-zinc-200 hover:bg-black/85"
                                  }`}
                                  title={
                                    isOffline
                                      ? "Salvo offline (clique para remover)"
                                      : "Baixar para ler offline"
                                  }
                                  aria-label="Baixar para ler offline"
                                >
                                  {dlPct !== undefined ? (
                                    <span className="text-[9px] font-bold">
                                      {dlPct}%
                                    </span>
                                  ) : isOffline ? (
                                    <WifiOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Download className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>

                              {/* Rodapé da capa: tamanho ou progresso */}
                              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/65 to-transparent p-2 pt-6">
                                <div className="flex items-center justify-between text-[10px] text-zinc-200">
                                  <span>
                                    {saved && saved.totalPages > 0
                                      ? `Pág. ${saved.currentPage}/${saved.totalPages}`
                                      : file.size
                                        ? formatFileSize(file.size)
                                        : ""}
                                  </span>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setReadIds(
                                        markComicAsRead(file.id, !isRead)
                                      );
                                    }}
                                    className="text-zinc-300 hover:text-emerald-400 transition"
                                    title={
                                      isRead
                                        ? "Desmarcar como lido"
                                        : "Marcar como lido"
                                    }
                                  >
                                    <CheckCircle2
                                      className={`w-3.5 h-3.5 ${isRead ? "text-emerald-400" : "opacity-60"}`}
                                    />
                                  </button>
                                </div>
                                {saved && saved.totalPages > 0 && (
                                  <div className="w-full h-1 bg-zinc-700 rounded-full overflow-hidden mt-1">
                                    <div
                                      className="h-full bg-red-600 rounded-full"
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                )}
                              </div>
                            </div>

                            <button
                              onClick={() => openDriveComic(file)}
                              className="mt-2 text-left text-xs sm:text-sm font-medium text-zinc-200 group-hover:text-white line-clamp-2 leading-snug"
                            >
                              {title}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {filteredFolders.length === 0 && filteredFiles.length === 0 && (
                  <div className="py-16 text-center text-zinc-500 text-sm">
                    {folderFilter || hideRead
                      ? "Nenhuma pasta ou HQ encontrada com esses filtros."
                      : "Nenhuma subpasta ou HQ encontrada nesta pasta."}
                  </div>
                )}
              </div>
            )}
              </>
            )}
          </div>
        )}

        {/* ==================== ABA 2: SAGAS ==================== */}
        {activeTab === "sagas" && (
          <SagasView
            sheetId={sagasSheetId}
            apiKey={apiKey || undefined}
            geminiApiKey={geminiApiKey || undefined}
            ratingsMap={ratingsMap}
            onRatingUpdated={() => {
              setRatings(getComicRatings());
              setCustomSagas(getCustomAiSagas());
            }}
            onSearchInDrive={handleSearchFromSagas}
            onOpenSagaIssue={handleOpenSagaIssue}
          />
        )}

        {/* ==================== ABA 3: FAVORITOS, DIÁRIO & ESTATÍSTICAS ==================== */}
        {activeTab === "favorites" && (
          <div className="space-y-6">
            {/* Alternador: Estatísticas & Diário IA | Favoritos & Offline */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFavoritesView("stats")}
                className={`inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full text-xs font-semibold border transition ${
                  favoritesView === "stats"
                    ? "bg-red-600 border-red-500 text-white shadow"
                    : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700"
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>Estatísticas & Diário IA</span>
              </button>
              <button
                type="button"
                onClick={() => setFavoritesView("favorites")}
                className={`inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full text-xs font-semibold border transition ${
                  favoritesView === "favorites"
                    ? "bg-red-600 border-red-500 text-white shadow"
                    : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700"
                }`}
              >
                <Heart className="w-3.5 h-3.5" />
                <span>Favoritos, Notas & Offline</span>
              </button>
            </div>

            {favoritesView === "stats" ? (
              <ProfileStatsView
                progressList={progressList}
                readIds={readIds}
                favorites={favorites}
                ratings={ratings}
                summaries={summaries}
                customSagas={customSagas}
                geminiApiKey={geminiApiKey || undefined}
                onDataChanged={refreshLocalState}
                onOpenMatchedComic={(matched, displayTitle) =>
                  handleOpenSagaIssue(matched, displayTitle, null)
                }
                onSearchInDrive={handleSearchFromSagas}
              />
            ) : (
              <div className="space-y-8">
            {/* Pastas Favoritas */}
            <section className="space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                Pastas Favoritas ({favoriteFolders.length})
              </h2>
              {favoriteFolders.length === 0 ? (
                <div className="rounded-xl bg-zinc-900/60 border border-zinc-800/80 p-5 text-xs text-zinc-400">
                  Toque no coração de qualquer pasta na Estante (ex: Vingadores,
                  Homem-Aranha) para fixar aqui.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                  {favoriteFolders.map((folder) => (
                    <div
                      key={folder.id}
                      className="flex items-center gap-2 p-2.5 pl-3.5 rounded-xl bg-zinc-900 border border-zinc-800"
                    >
                      <button
                        onClick={() =>
                          handleJumpToFolder(folder.id, folder.name)
                        }
                        className="flex items-center gap-3 flex-1 min-w-0 text-left"
                      >
                        <div className="w-10 h-10 rounded-lg bg-red-600/15 text-red-500 flex items-center justify-center shrink-0">
                          <Folder className="w-5 h-5" />
                        </div>
                        <span className="text-sm font-medium text-zinc-100 truncate">
                          {folder.name}
                        </span>
                      </button>
                      <button
                        onClick={() =>
                          setFavorites(
                            toggleFavorite({
                              id: folder.id,
                              name: folder.name,
                              type: "folder",
                            })
                          )
                        }
                        className="w-9 h-9 rounded-lg flex items-center justify-center text-red-500"
                        aria-label="Remover dos favoritos"
                      >
                        <Heart className="w-4 h-4 fill-red-500" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* HQs Favoritas */}
            <section className="space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                HQs Favoritas ({favoriteFiles.length})
              </h2>
              {favoriteFiles.length === 0 ? (
                <div className="rounded-xl bg-zinc-900/60 border border-zinc-800/80 p-5 text-xs text-zinc-400">
                  Nenhuma HQ favoritada ainda.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                  {favoriteFiles.map((fav) => (
                    <div key={fav.id} className="relative group">
                      <button
                        onClick={() => openFromFavoriteFile(fav)}
                        className="w-full text-left active:scale-[0.98] transition"
                      >
                        <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800">
                          {fav.hasThumbnail ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={getThumbUrl(fav.id)}
                              alt={fav.name}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center p-3 text-center">
                              <BookOpen className="w-7 h-7 text-red-500/80" />
                            </div>
                          )}
                          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-red-600/90 text-[10px] font-bold uppercase text-white">
                            {(fav.format || "pdf").toUpperCase()}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs font-medium text-zinc-200 line-clamp-2">
                          {cleanComicTitle(fav.name)}
                        </p>
                      </button>

                      <button
                        onClick={() =>
                          setFavorites(
                            toggleFavorite({
                              id: fav.id,
                              name: fav.name,
                              type: "file",
                            })
                          )
                        }
                        className="absolute top-2 right-2 w-7 h-7 rounded-full bg-red-600 text-white flex items-center justify-center"
                        aria-label="Remover dos favoritos"
                      >
                        <Heart className="w-3.5 h-3.5 fill-white" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Minhas Avaliações (0 a 10) */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                  <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                  Minhas Avaliações ({ratings.length})
                </h2>
              </div>

              {ratings.length === 0 ? (
                <div className="rounded-xl bg-zinc-900/60 border border-zinc-800/80 p-5 text-xs text-zinc-400">
                  Ao terminar uma HQ no leitor (ou tocando em &ldquo;Nota&rdquo;
                  no topo do leitor / na aba Sagas), suas notas de 0 a 10
                  aparecem organizadas aqui.
                </div>
              ) : (
                <div className="space-y-2">
                  {[...ratings]
                    .sort((a, b) => b.score - a.score || b.ratedAt - a.ratedAt)
                    .map((rating) => (
                      <div
                        key={rating.id}
                        className="flex items-center justify-between gap-3 p-3 rounded-xl bg-zinc-900 border border-zinc-800"
                      >
                        <button
                          onClick={async () => {
                            const nextComic = await resolveNextComicAsync(
                              rating.id,
                              rating.folderId
                            );
                            const saved = progressMap.get(rating.id);
                            setActiveComic({
                              source: {
                                type: "drive",
                                id: rating.id,
                                title: rating.title,
                                format: rating.format || "pdf",
                                apiKey: apiKey || undefined,
                                hasThumbnail: rating.hasThumbnail,
                                folderId: rating.folderId,
                              },
                              initialPage: saved?.currentPage || 1,
                              nextComic,
                            });
                          }}
                          className="flex items-center gap-3 flex-1 min-w-0 text-left"
                        >
                          <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-400 flex flex-col items-center justify-center shrink-0">
                            <span className="text-sm font-extrabold leading-none">
                              {rating.score}
                            </span>
                            <span className="text-[9px] text-amber-300/80">
                              /10
                            </span>
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-white truncate">
                              {rating.title}
                            </p>
                            {rating.note && (
                              <p className="text-xs text-zinc-400 line-clamp-2 mt-0.5">
                                {rating.note}
                              </p>
                            )}
                          </div>
                        </button>

                        <button
                          onClick={() =>
                            setRatings(removeComicRating(rating.id))
                          }
                          className="w-9 h-9 rounded-lg bg-zinc-800 text-zinc-400 hover:text-red-400 flex items-center justify-center shrink-0"
                          aria-label="Remover nota"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </section>

            {/* Baixados Offline (IndexedDB) */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                  <WifiOff className="w-3.5 h-3.5 text-emerald-400" />
                  Salvos Offline ({offlineComics.length})
                </h2>
                {totalOfflineBytes > 0 && (
                  <span className="text-[11px] text-zinc-400">
                    {formatFileSize(totalOfflineBytes)} no aparelho
                  </span>
                )}
              </div>

              {offlineComics.length === 0 ? (
                <div className="rounded-xl bg-zinc-900/60 border border-zinc-800/80 p-5 text-xs text-zinc-400">
                  Clique no ícone de download nas capas das HQs para salvar no
                  celular e ler mesmo sem internet.
                </div>
              ) : (
                <div className="space-y-2">
                  {offlineComics.map((meta) => (
                    <div
                      key={meta.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl bg-zinc-900 border border-zinc-800"
                    >
                      <button
                        onClick={() => openFromOffline(meta)}
                        className="flex items-center gap-3 flex-1 min-w-0 text-left"
                      >
                        <div className="w-10 h-10 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                          <WifiOff className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">
                            {meta.title}
                          </p>
                          <p className="text-[11px] text-zinc-400">
                            {meta.format.toUpperCase()} •{" "}
                            {formatFileSize(meta.size)}
                          </p>
                        </div>
                      </button>

                      <button
                        onClick={async () => {
                          await deleteOfflineComic(meta.id);
                          setOfflineComics(await listOfflineComics());
                        }}
                        className="w-9 h-9 rounded-lg bg-zinc-800 text-zinc-400 hover:text-red-400 flex items-center justify-center shrink-0"
                        aria-label="Excluir cópia offline"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
              </div>
            )}
          </div>
        )}

        {/* ==================== ABA 4: BUSCA GLOBAL ==================== */}
        {activeTab === "search" && (
          <div className="space-y-5">
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={globalQuery}
                  onChange={(e) => setGlobalQuery(e.target.value)}
                  placeholder="Buscar herói ou saga em toda a biblioteca..."
                  autoFocus
                  className="w-full h-11 pl-10 pr-10 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-500"
                />
                {globalQuery && (
                  <button
                    onClick={() => setGlobalQuery("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                    aria-label="Limpar busca"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Atalhos rápidos */}
              <div className="flex flex-wrap gap-1.5">
                {QUICK_SEARCH_TAGS.map((tag) => (
                  <button
                    key={tag}
                    onClick={() => setGlobalQuery(tag)}
                    className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 hover:border-red-500/50 text-xs text-zinc-300 transition"
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>

            {globalLoading && (
              <div className="py-12 flex flex-col items-center gap-2 text-zinc-400">
                <Loader2 className="w-7 h-7 text-red-500 animate-spin" />
                <p className="text-xs">Buscando em todas as pastas do Drive...</p>
              </div>
            )}

            {!globalLoading && globalResults && (
              <div className="space-y-3">
                <p className="text-xs text-zinc-500">
                  {globalResults.folders.length} pastas encontradas (de{" "}
                  {globalResults.totalIndexedFolders} indexadas)
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                  {globalResults.folders.map((folder) => {
                    const isFav = favoriteIdSet.has(folder.id);
                    return (
                      <div
                        key={folder.id}
                        className="flex items-center gap-2 p-2.5 pl-3.5 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-700 transition"
                      >
                        <button
                          onClick={() =>
                            handleJumpToFolder(folder.id, folder.name)
                          }
                          className="flex items-center gap-3 flex-1 min-w-0 text-left"
                        >
                          <div className="w-10 h-10 rounded-lg bg-red-600/15 text-red-500 flex items-center justify-center shrink-0">
                            <Folder className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <span className="text-sm font-medium text-zinc-100 block truncate">
                              {folder.name}
                            </span>
                            {folder.parentName && (
                              <span className="text-[11px] text-zinc-500 block truncate">
                                {folder.parentName}
                              </span>
                            )}
                          </div>
                        </button>

                        <button
                          onClick={() =>
                            setFavorites(
                              toggleFavorite({
                                id: folder.id,
                                name: folder.name,
                                type: "folder",
                              })
                            )
                          }
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                            isFav ? "text-red-500" : "text-zinc-500"
                          }`}
                          aria-label="Favoritar pasta"
                        >
                          <Heart
                            className={`w-4 h-4 ${isFav ? "fill-red-500" : ""}`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {globalResults.folders.length === 0 && (
                  <p className="py-10 text-center text-sm text-zinc-500">
                    Nenhuma pasta encontrada para &ldquo;{globalQuery}&rdquo;.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Barra de Navegação Inferior (Mobile App Style) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#0c0c0f]/95 backdrop-blur-lg border-t border-zinc-800/90 px-2 pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-cols-4 h-16 max-w-md mx-auto">
          {navItems.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex flex-col items-center justify-center gap-1 transition active:scale-95 ${
                  active ? "text-red-500" : "text-zinc-400"
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {tab.badge && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-[9px] font-bold text-white flex items-center justify-center">
                      {tab.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-semibold">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modal de Configurações */}
      {settingsOpen && (
        <div className="fixed inset-0 z-40 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-zinc-950 border border-zinc-800 rounded-t-2xl sm:rounded-2xl p-5 sm:p-6 space-y-5 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Settings className="w-4 h-4 text-red-500" />
                Configurações
              </h2>
              <button
                onClick={() => setSettingsOpen(false)}
                className="w-8 h-8 rounded-full bg-zinc-900 flex items-center justify-center text-zinc-400 hover:text-white"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-4">
              {/* Sincronização Automática na Nuvem (PC ↔ Celular) */}
              <div className="rounded-xl bg-emerald-950/25 border border-emerald-500/30 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                    <Cloud className="w-4 h-4" />
                    Sincronização na Nuvem (PC ↔ Celular)
                  </label>
                  {syncFeedback && (
                    <span className="text-[11px] font-semibold text-emerald-400">
                      {syncFeedback}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-zinc-400 leading-snug">
                  Digite o <strong>mesmo código pessoal</strong> no PC e no
                  celular para sincronizar automaticamente progresso, páginas,
                  favoritos, notas, resumos IA e sagas.
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={draftSyncCode}
                    onChange={(e) => setDraftSyncCode(e.target.value)}
                    placeholder="Ex: kelvin-marvel-2026"
                    className="flex-1 h-9 px-3 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                  />
                  {draftSyncCode.trim().length >= 3 && (
                    <button
                      type="button"
                      disabled={syncBusy}
                      onClick={() => {
                        const clean = draftSyncCode.trim();
                        saveSyncCode(clean);
                        setSyncCode(clean);
                        runCloudSync(clean);
                      }}
                      className="px-3 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shrink-0 disabled:opacity-50"
                    >
                      {syncBusy ? "..." : "Sincronizar"}
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300 block">
                  Google Drive API Key (opcional se configurada no servidor)
                </label>
                <input
                  type="password"
                  value={draftApiKey}
                  onChange={(e) => setDraftApiKey(e.target.value)}
                  placeholder="AIzaSy..."
                  className="w-full h-10 px-3 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300 block">
                  Gemini API Key (IA para Balões e Texto Nítido)
                </label>
                <input
                  type="password"
                  value={draftGeminiKey}
                  onChange={(e) => setDraftGeminiKey(e.target.value)}
                  placeholder="Opcional se já configurada no servidor..."
                  className="w-full h-10 px-3 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300 block">
                  Pasta principal do Google Drive
                </label>
                <input
                  type="text"
                  value={draftFolderInput}
                  onChange={(e) => setDraftFolderInput(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/..."
                  className="w-full h-10 px-3 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300 block">
                  Planilha de Sagas (Google Sheets / .xlsx)
                </label>
                <input
                  type="text"
                  value={draftSagasInput}
                  onChange={(e) => setDraftSagasInput(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="w-full h-10 px-3 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                />
              </div>

              {settingsError && (
                <p className="text-xs text-red-400">{settingsError}</p>
              )}

              <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-3.5 text-xs text-zinc-400 flex items-center justify-between gap-2">
                <span>Precisa gerar uma API Key gratuita?</span>
                <a
                  href="https://console.cloud.google.com/apis/credentials"
                  target="_blank"
                  rel="noreferrer"
                  className="text-red-400 underline inline-flex items-center gap-1 shrink-0"
                >
                  Google Cloud
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="px-4 h-10 rounded-xl bg-zinc-900 text-zinc-300 text-sm font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 h-10 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold active:scale-95 transition"
                >
                  Salvar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
