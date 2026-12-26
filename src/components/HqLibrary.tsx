"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ChevronRight,
  Folder,
  FolderOpen,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  Upload,
  X,
  AlertCircle,
  ExternalLink,
  Trash2,
} from "lucide-react";
import {
  cleanComicTitle,
  DEFAULT_FOLDER_ID,
  detectComicFormat,
  DriveFolderResponse,
  DriveItem,
  extractDriveFolderId,
  formatFileSize,
  ReadingProgress,
} from "@/lib/drive";
import {
  getReadingProgressList,
  getSavedApiKey,
  getSavedRootFolderId,
  removeReadingProgress,
  saveApiKey,
  saveRootFolderId,
} from "@/lib/storage";
import { ComicBookReader, ComicSource } from "@/components/ComicBookReader";

interface BreadcrumbItem {
  id: string;
  name: string;
}

export function HqLibrary() {
  const [apiKey, setApiKey] = useState("");
  const [rootFolderId, setRootFolderId] = useState(DEFAULT_FOLDER_ID);
  const [currentFolderId, setCurrentFolderId] = useState(DEFAULT_FOLDER_ID);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([]);

  const [folderData, setFolderData] = useState<DriveFolderResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [progressList, setProgressList] = useState<ReadingProgress[]>([]);
  const [activeComic, setActiveComic] = useState<{
    source: ComicSource;
    initialPage: number;
  } | null>(null);

  // Modal de configurações
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftApiKey, setDraftApiKey] = useState("");
  const [draftFolderInput, setDraftFolderInput] = useState("");
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const localBlobUrlRef = useRef<string | null>(null);

  // Carregar preferências e progresso salvo no dispositivo
  useEffect(() => {
    const savedKey = getSavedApiKey();
    const savedRoot = getSavedRootFolderId();
    setApiKey(savedKey);
    setDraftApiKey(savedKey);
    setRootFolderId(savedRoot);
    setCurrentFolderId(savedRoot);
    setDraftFolderInput(savedRoot);
    setProgressList(getReadingProgressList());
  }, []);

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

  // Limpar ObjectURL de PDFs locais ao desmontar
  useEffect(() => {
    return () => {
      if (localBlobUrlRef.current) {
        URL.revokeObjectURL(localBlobUrlRef.current);
      }
    };
  }, []);

  const progressMap = useMemo(() => {
    const map = new Map<string, ReadingProgress>();
    for (const p of progressList) {
      map.set(p.id, p);
    }
    return map;
  }, [progressList]);

  const filteredFolders = useMemo(() => {
    if (!folderData) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return folderData.folders;
    return folderData.folders.filter((f) => f.name.toLowerCase().includes(q));
  }, [folderData, searchQuery]);

  const filteredFiles = useMemo(() => {
    if (!folderData) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return folderData.files;
    return folderData.files.filter((f) => f.name.toLowerCase().includes(q));
  }, [folderData, searchQuery]);

  const openDriveComic = (item: DriveItem) => {
    const saved = progressMap.get(item.id);
    const format =
      item.format || detectComicFormat(item.name, item.mimeType) || "pdf";
    const parsedSize = item.size ? Number(item.size) : undefined;
    setActiveComic({
      source: {
        type: "drive",
        id: item.id,
        title: cleanComicTitle(item.name),
        format,
        fileSize: parsedSize && Number.isFinite(parsedSize) ? parsedSize : undefined,
        apiKey: apiKey || undefined,
        hasThumbnail: item.hasThumbnail,
        folderId: currentFolderId,
      },
      initialPage: saved?.currentPage || 1,
    });
  };

  const openFromProgress = (entry: ReadingProgress) => {
    if (entry.source !== "drive") return;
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
      },
      initialPage: entry.currentPage || 1,
    });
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
    });

    // Reset input para permitir reabrir o mesmo arquivo
    e.target.value = "";
  };

  const handleCloseReader = () => {
    setActiveComic(null);
    setProgressList(getReadingProgressList());
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsError(null);

    const parsedFolder =
      extractDriveFolderId(draftFolderInput) || DEFAULT_FOLDER_ID;
    if (draftFolderInput.trim() && !extractDriveFolderId(draftFolderInput)) {
      setSettingsError(
        "Link ou ID de pasta do Google Drive inválido. Cole a URL completa da pasta."
      );
      return;
    }

    const cleanedKey = draftApiKey.trim();
    saveApiKey(cleanedKey);
    saveRootFolderId(parsedFolder);

    setApiKey(cleanedKey);
    setRootFolderId(parsedFolder);
    setBreadcrumbs([]);
    setCurrentFolderId(parsedFolder);
    setSettingsOpen(false);
    fetchFolder(parsedFolder, cleanedKey);
  };

  const driveProgressList = progressList.filter((p) => p.source === "drive");

  const getThumbUrl = (fileId: string) => {
    const params = apiKey ? `?apiKey=${encodeURIComponent(apiKey)}` : "";
    return `/api/drive/thumbnail/${encodeURIComponent(fileId)}${params}`;
  };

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

      {/* Leitor em tela cheia quando uma HQ estiver aberta */}
      {activeComic && (
        <ComicBookReader
          source={activeComic.source}
          initialPage={activeComic.initialPage}
          onClose={handleCloseReader}
        />
      )}

      {/* Header fixo */}
      <header className="sticky top-0 z-20 bg-[#09090b]/90 backdrop-blur-md border-b border-zinc-800/80">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <button
            onClick={() => {
              setBreadcrumbs([]);
              setCurrentFolderId(rootFolderId);
              setSearchQuery("");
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
                setDraftApiKey(apiKey);
                setDraftFolderInput(rootFolderId);
                setSettingsError(null);
                setSettingsOpen(true);
              }}
              className="flex items-center justify-center w-9 h-9 rounded-lg bg-zinc-900 border border-zinc-700/80 text-zinc-200 hover:bg-zinc-800 active:scale-95 transition"
              aria-label="Configurações do Google Drive"
              title="Configurações do Google Drive"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-5 space-y-7 pb-16">
        {/* Seção: Continuar Lendo */}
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
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent p-2 pt-6">
                          <span className="text-[10px] font-semibold text-zinc-200 block mb-1">
                            Pág. {item.currentPage}/{item.totalPages}
                          </span>
                          <div className="w-full h-1 bg-zinc-700/80 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-red-600 rounded-full"
                              style={{ width: `${pct}%` }}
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

        {/* Barra de Breadcrumb + Busca */}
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
                            setSearchQuery("");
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

            <button
              onClick={() => fetchFolder(currentFolderId)}
              disabled={loading}
              className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition disabled:opacity-40"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
              <span>Atualizar</span>
            </button>
          </div>

          {folderData &&
            (folderData.folders.length > 0 || folderData.files.length > 0) && (
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filtrar pastas ou HQs nesta pasta..."
                  className="w-full h-10 pl-10 pr-9 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-red-500/70 transition"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                    aria-label="Limpar busca"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
        </section>

        {/* Estado: Carregando */}
        {loading && (
          <div className="py-20 flex flex-col items-center justify-center gap-3 text-zinc-400">
            <Loader2 className="w-8 h-8 text-red-500 animate-spin" />
            <p className="text-sm">Carregando estante do Google Drive...</p>
          </div>
        )}

        {/* Estado: Falta API Key */}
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
                  A pasta da Marvel já está pré-configurada. Para o app listar
                  as subpastas e abrir os PDFs direto do Drive compartilhado,
                  você só precisa de uma{" "}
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
                <span>Testar com um PDF local</span>
              </button>
            </div>
          </div>
        )}

        {/* Estado: Outro erro */}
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

        {/* Conteúdo da Pasta: Subpastas + HQs */}
        {!loading && folderData && (
          <div className="space-y-8">
            {/* Subpastas */}
            {filteredFolders.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                  Pastas ({filteredFolders.length})
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                  {filteredFolders.map((folder) => (
                    <button
                      key={folder.id}
                      onClick={() => {
                        setCurrentFolderId(folder.id);
                        setSearchQuery("");
                      }}
                      className="flex items-center gap-3 p-3.5 rounded-xl bg-zinc-900/90 border border-zinc-800/90 hover:border-zinc-700 hover:bg-zinc-800/70 active:scale-[0.99] transition text-left"
                    >
                      <div className="w-10 h-10 rounded-lg bg-red-600/15 text-red-500 flex items-center justify-center shrink-0">
                        <Folder className="w-5 h-5" />
                      </div>
                      <span className="text-sm font-medium text-zinc-100 line-clamp-2 flex-1">
                        {folder.name}
                      </span>
                      <ChevronRight className="w-4 h-4 text-zinc-600 shrink-0" />
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Arquivos PDF (HQs) */}
            {filteredFiles.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                  HQs — PDF / CBR / CBZ ({filteredFiles.length})
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 sm:gap-4">
                  {filteredFiles.map((file) => {
                    const title = cleanComicTitle(file.name);
                    const saved = progressMap.get(file.id);
                    const pct =
                      saved && saved.totalPages > 0
                        ? Math.round((saved.currentPage / saved.totalPages) * 100)
                        : 0;

                    return (
                      <button
                        key={file.id}
                        onClick={() => openDriveComic(file)}
                        className="group text-left flex flex-col active:scale-[0.98] transition"
                      >
                        <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 group-hover:border-red-500/60 shadow-lg transition">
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

                          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded-md bg-red-600/90 text-[10px] font-bold uppercase tracking-wide text-white shadow">
                            {(
                              file.format ||
                              detectComicFormat(file.name, file.mimeType) ||
                              "pdf"
                            ).toUpperCase()}
                          </span>

                          {file.size && (
                            <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-md bg-black/75 backdrop-blur-sm text-[10px] font-medium text-zinc-300">
                              {formatFileSize(file.size)}
                            </span>
                          )}

                          {saved && (
                            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/70 to-transparent p-2 pt-6">
                              <span className="text-[10px] font-semibold text-zinc-200 block mb-1">
                                Pág. {saved.currentPage}/{saved.totalPages}
                              </span>
                              <div className="w-full h-1 bg-zinc-700 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-red-600 rounded-full"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          )}
                        </div>

                        <p className="mt-2 text-xs sm:text-sm font-medium text-zinc-200 group-hover:text-white line-clamp-2 leading-snug">
                          {title}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Pasta vazia */}
            {filteredFolders.length === 0 && filteredFiles.length === 0 && (
              <div className="py-16 text-center text-zinc-500 text-sm">
                {searchQuery
                  ? "Nenhuma pasta ou HQ encontrada com esse filtro."
                  : "Nenhuma subpasta ou arquivo PDF encontrado nesta pasta."}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Modal de Configurações (API Key + Pasta do Drive) */}
      {settingsOpen && (
        <div className="fixed inset-0 z-40 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-zinc-950 border border-zinc-800 rounded-t-2xl sm:rounded-2xl p-5 sm:p-6 space-y-5 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Settings className="w-4 h-4 text-red-500" />
                Configurar Google Drive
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
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300 block">
                  Google Drive API Key
                </label>
                <input
                  type="password"
                  value={draftApiKey}
                  onChange={(e) => setDraftApiKey(e.target.value)}
                  placeholder="AIzaSy..."
                  className="w-full h-10 px-3 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                />
                <p className="text-[11px] text-zinc-500">
                  Salva localmente no seu navegador (ou configure{" "}
                  <code className="text-zinc-300">GOOGLE_DRIVE_API_KEY</code> no{" "}
                  <code className="text-zinc-300">.env.local</code>).
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300 block">
                  Link ou ID da Pasta do Google Drive
                </label>
                <input
                  type="text"
                  value={draftFolderInput}
                  onChange={(e) => setDraftFolderInput(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/..."
                  className="w-full h-10 px-3 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                />
              </div>

              {settingsError && (
                <p className="text-xs text-red-400">{settingsError}</p>
              )}

              <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-3.5 space-y-2 text-xs text-zinc-400">
                <p className="font-semibold text-zinc-200">
                  Como gerar sua API Key gratuita (2 min):
                </p>
                <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                  <li>
                    Acesse o{" "}
                    <a
                      href="https://console.cloud.google.com/apis/library/drive.googleapis.com"
                      target="_blank"
                      rel="noreferrer"
                      className="text-red-400 underline inline-flex items-center gap-0.5"
                    >
                      Google Cloud Console
                      <ExternalLink className="w-3 h-3" />
                    </a>{" "}
                    e crie (ou escolha) um projeto.
                  </li>
                  <li>
                    Clique em <strong className="text-zinc-200">Ativar</strong>{" "}
                    na <em>Google Drive API</em>.
                  </li>
                  <li>
                    Vá em{" "}
                    <strong className="text-zinc-200">
                      Credenciais &rarr; Criar credenciais &rarr; Chave de API
                    </strong>
                    .
                  </li>
                  <li>Cole a chave gerada acima e clique em Salvar.</li>
                </ol>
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
                  Salvar e conectar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
