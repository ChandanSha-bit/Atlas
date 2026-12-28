"use client";

import { useState, useEffect, useRef, useCallback, useSyncExternalStore } from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";

import toast, { Toaster } from "react-hot-toast";

import api, { refreshSession } from "@/lib/axios";

import { useAuthStore } from "@/store/useAuthStore";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface DocumentSource {
  documentId: string;
  title: string;
  filename?: string;
  chunkIndex: number;
  snippet?: string;
}

interface UploadedDocument {
  _id: string;
  filename: string;
  title?: string;
  kind: "pdf" | "markdown" | "text" | "code";
  size: number;
  chunkCount: number;
  status: "processing" | "ready" | "failed";
  createdAt?: string;
}

interface Message {
  _id?: string;
  role: "user" | "assistant";
  content: string;
  type?: "text" | "image";
  imageUrl?: string;
  modelId?: string;
  sources?: DocumentSource[];
}

interface Chat {
  _id: string;
  title?: string;
  messages: Message[];
  modelId?: string;
  persona?: string;
  systemPrompt?: string;
}

interface ModelOption {
  id: string;
  label: string;
  description: string;
  provider: string;
  capability: string;
}

interface PersonaOption {
  id: string;
  name: string;
  description: string;
  icon: string;
}

interface StreamEvent {
  type: "meta" | "delta" | "done" | "error";
  chatId?: string;
  content?: string;
  energy?: number;
  message?: string;
  model?: string;
  persona?: string;
  sources?: DocumentSource[];
  userMessageId?: string;
  assistantMessageId?: string;
  title?: string;
}

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";
const DEFAULT_MODEL_ID = "llama-3.3-70b-versatile";
const DEFAULT_PERSONA_ID = "default";

const FALLBACK_MODELS: ModelOption[] = [
  { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B", description: "Balanced flagship model.", provider: "groq", capability: "balanced" },
  { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B Instant", description: "Fastest responses.", provider: "groq", capability: "fast" },
  { id: "deepseek-r1-distill-llama-70b", label: "DeepSeek R1 Distill 70B", description: "Step-by-step reasoning.", provider: "groq", capability: "reasoning" },
  { id: "qwen-2.5-coder-32b", label: "Qwen 2.5 Coder 32B", description: "Code generation and debugging.", provider: "groq", capability: "coding" },
];

const FALLBACK_PERSONAS: PersonaOption[] = [
  { id: "default", name: "Atlas", description: "Balanced, helpful creative partner.", icon: "spa" },
  { id: "coder", name: "Code Architect", description: "Senior engineer for code, debugging and architecture.", icon: "code" },
  { id: "writer", name: "Wordsmith", description: "Editor and writer for polished, expressive prose.", icon: "edit_note" },
  { id: "analyst", name: "Analyst", description: "Structured thinker for research and insight.", icon: "query_stats" },
  { id: "tutor", name: "Mentor", description: "Patient teacher who explains step by step.", icon: "school" },
  { id: "custom", name: "Custom", description: "Your own custom instructions.", icon: "tune" },
];

const subscribeNoop = () => () => {};
const getClientHydrated = () => true;
const getServerHydrated = () => false;

const DEFAULT_SIDEBAR_WIDTH = 208;
const MIN_SIDEBAR_WIDTH = 150;
const MAX_SIDEBAR_WIDTH = 380;
const SIDEBAR_STORAGE_KEY = "Atlas-chat-sidebar";
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const DOCUMENT_ACCEPT =
  ".pdf,.md,.markdown,.mdx,.txt,.csv,.tsv,.json,.jsonl,.xml,.yaml,.yml,.log,.ini,.toml,.html,.htm,.js,.jsx,.mjs,.cjs,.ts,.tsx,.py,.java,.c,.h,.cpp,.hpp,.cc,.cs,.go,.rs,.rb,.php,.swift,.kt,.kts,.sql,.sh,.bash,.zsh,.vue,.svelte,.dart,.lua,.r,.scala,.css,.scss,.less,.graphql,.gql";

const getRequestErrorMessage = (error: unknown, fallback: string): string => {
  const candidate = error as {
    message?: string;
    response?: { data?: { message?: string } };
  };
  return candidate?.response?.data?.message || candidate?.message || fallback;
};

const getDocumentIcon = (kind: UploadedDocument["kind"]): string => {
  if (kind === "pdf") return "picture_as_pdf";
  if (kind === "code") return "code";
  if (kind === "markdown") return "article";
  return "description";
};

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

const triggerDownload = (filename: string, content: string, mimeType: string) => {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
};

const sanitizeFileTitle = (title: string): string =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "atlas-conversation";

interface JobStatusResponse {
  jobId: string;
  state: string;
  result?: {
    imageUrl?: string;
    energy?: number;
    documentId?: string;
    filename?: string;
    chunkCount?: number;
  };
  error?: string;
}

function readSidebarPreferences(): { width: number; collapsed: boolean } {
  if (typeof window === "undefined") {
    return { width: DEFAULT_SIDEBAR_WIDTH, collapsed: false };
  }
  try {
    const raw = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    if (!raw) return { width: DEFAULT_SIDEBAR_WIDTH, collapsed: false };
    const parsed = JSON.parse(raw) as { width?: unknown; collapsed?: unknown };
    const width =
      typeof parsed.width === "number" && Number.isFinite(parsed.width)
        ? Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(parsed.width)))
        : DEFAULT_SIDEBAR_WIDTH;
    return { width, collapsed: parsed.collapsed === true };
  } catch {
    return { width: DEFAULT_SIDEBAR_WIDTH, collapsed: false };
  }
}

async function consumeSse(response: Response, onEvent: (event: StreamEvent) => void) {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("Streaming is not supported in this browser.");
  }
  const decoder = new TextDecoder();
  let buffer = "";

  const emit = (rawEvent: string) => {
    const data = rawEvent
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) return;
    try {
      onEvent(JSON.parse(data) as StreamEvent);
    } catch {
      // Ignore malformed SSE payloads
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let match: RegExpExecArray | null;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const rawEvent = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        emit(rawEvent);
      }
    }
    if (buffer.trim()) emit(buffer);
  } finally {
    reader.releaseLock();
  }
}

export default function ChatPage() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [chatId, setChatId] = useState<string | null>(null);
  const [chatHistory, setChatHistory] = useState<Chat[]>([]);
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");

  // Mobile sidebar state
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Pagination state
  const [historyPage, setHistoryPage] = useState(1);
  const [hasMoreHistory, setHasMoreHistory] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);

  // Image generation state
  const [showImageModal, setShowImageModal] = useState(false);
  const [imagePrompt, setImagePrompt] = useState("");
  const [imageSize, setImageSize] = useState<"1024x1024" | "1024x1792" | "1792x1024">("1024x1024");
  const [imageQuality, setImageQuality] = useState<"standard" | "hd">("standard");
  const [imageGenerating, setImageGenerating] = useState(false);

  // Delete confirmation state
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // RAG document state
  const [documents, setDocuments] = useState<UploadedDocument[]>([]);
  const [uploadingDocument, setUploadingDocument] = useState(false);
  const [deletingDocumentId, setDeletingDocumentId] = useState<string | null>(null);

  // Model & persona state
  const [models, setModels] = useState<ModelOption[]>(FALLBACK_MODELS);
  const [personas, setPersonas] = useState<PersonaOption[]>(FALLBACK_PERSONAS);
  const [selectedModel, setSelectedModel] = useState(DEFAULT_MODEL_ID);
  const [selectedPersona, setSelectedPersona] = useState(DEFAULT_PERSONA_ID);
  const [customPrompt, setCustomPrompt] = useState("");
  const [showPersonaModal, setShowPersonaModal] = useState(false);
  const [personaPick, setPersonaPick] = useState(DEFAULT_PERSONA_ID);
  const [personaDraft, setPersonaDraft] = useState("");
  const [savingPersona, setSavingPersona] = useState(false);
  const [isStreamingText, setIsStreamingText] = useState(false);
  const loadingHistoryRef = useRef(false);
  const abortStreamRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const handleOutsideClick = () => {
      setActiveMenuId(null);
      setShowExportMenu(false);
    };
    window.addEventListener("click", handleOutsideClick);
    return () => window.removeEventListener("click", handleOutsideClick);
  }, []);

  useEffect(() => {
    if (mobileSidebarOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => { document.body.style.overflow = ""; };
  }, [mobileSidebarOpen]);

  // --- RESIZABLE SIDEBAR STATES & HANDLERS ---
  const [sidebarWidth, setSidebarWidth] = useState(() => readSidebarPreferences().width);
  const [isResizing, setIsResizing] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(() => readSidebarPreferences().collapsed);

  useEffect(() => {
    if (isResizing) return;
    try {
      window.localStorage.setItem(
        SIDEBAR_STORAGE_KEY,
        JSON.stringify({ width: sidebarWidth, collapsed: isCollapsed })
      );
    } catch {
      // Ignore storage errors (private mode / quota)
    }
  }, [sidebarWidth, isCollapsed, isResizing]);

  const startResizing = useCallback((e: React.MouseEvent) => {
    setIsResizing(true);
    e.preventDefault();
  }, []);

  const stopResizing = useCallback(() => {
    setIsResizing(false);
  }, []);

  const resize = useCallback((e: MouseEvent) => {
    if (isResizing) {
      const newWidth = e.clientX;
      if (newWidth < 100) {
        setIsCollapsed(true);
      } else {
        setIsCollapsed(false);
        const clampedWidth = Math.max(MIN_SIDEBAR_WIDTH, Math.min(newWidth, MAX_SIDEBAR_WIDTH));
        setSidebarWidth(clampedWidth);
      }
    }
  }, [isResizing]);

  useEffect(() => {
    if (isResizing) {
      window.addEventListener("mousemove", resize);
      window.addEventListener("mouseup", stopResizing);
    }
    return () => {
      window.removeEventListener("mousemove", resize);
      window.removeEventListener("mouseup", stopResizing);
    };
  }, [isResizing, resize, stopResizing]);

  // --- REFS & HOOKS ---
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement>(null);
  const documentsRequestIdRef = useRef(0);
  const isNearBottomRef = useRef(true);
  const prevMessageCountRef = useRef(0);
  const prevChatIdRef = useRef<string | null>(null);
  const router = useRouter();
  const { user } = useAuthStore();

  // --- ROUTE PROTECTION ---
  // Becomes true only after hydration, so persisted auth state never causes an SSR mismatch.
  const authReady = useSyncExternalStore(subscribeNoop, getClientHydrated, getServerHydrated);
  useEffect(() => {
    if (authReady && !user) {
      router.push("/login");
    }
  }, [authReady, user, router]);

  // --- LOAD CHAT HISTORY (On Mount + Pagination) ---
  const fetchHistory = useCallback(async (page = 1, append = false) => {
    if (loadingHistoryRef.current) return;
    loadingHistoryRef.current = true;
    setLoadingHistory(true);
    try {
      const res = await api.get(`/chat?page=${page}&limit=30`);
      const { data, totalPages } = res.data;
      setChatHistory(prev => append ? [...prev, ...data] : data);
      setHistoryPage(page);
      setHasMoreHistory(page < totalPages);
    } catch {
      // Silently fail
    } finally {
      loadingHistoryRef.current = false;
      setLoadingHistory(false);
      setHistoryLoaded(true);
    }
  }, []);

  const loadMoreHistory = useCallback(() => {
    if (!loadingHistory && hasMoreHistory) {
      fetchHistory(historyPage + 1, true);
    }
  }, [loadingHistory, hasMoreHistory, historyPage, fetchHistory]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setTimeout(() => { void fetchHistory(1); }, 0);
    return () => window.clearTimeout(timer);
  }, [user, fetchHistory]);

  // --- LOAD UPLOADED DOCUMENTS (library docs + docs attached to this chat) ---
  const fetchDocuments = useCallback(async (targetChatId?: string | null) => {
    const requestId = ++documentsRequestIdRef.current;
    try {
      const res = await api.get("/documents", {
        params: targetChatId ? { chatId: targetChatId } : {},
      });
      if (requestId !== documentsRequestIdRef.current) return;
      const docs = res.data?.data;
      setDocuments(Array.isArray(docs) ? docs : []);
    } catch {
      // Keep the current document list if loading fails
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    const timer = window.setTimeout(() => { void fetchDocuments(chatId); }, 0);
    return () => window.clearTimeout(timer);
  }, [user, chatId, fetchDocuments]);

  // --- LOAD AVAILABLE MODELS & PERSONAS ---
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get("/chat/options");
        if (cancelled) return;
        const options = res.data?.data;
        if (Array.isArray(options?.models) && options.models.length > 0) {
          setModels(options.models);
        }
        if (Array.isArray(options?.personas) && options.personas.length > 0) {
          setPersonas(options.personas);
        }
        if (typeof options?.defaultModel === "string") {
          setSelectedModel((prev) => (prev === DEFAULT_MODEL_ID ? options.defaultModel : prev));
        }
      } catch {
        // Keep fallback model/persona lists
      }
    })();
    return () => { cancelled = true; };
  }, [user]);

  // --- ABORT STREAM ON UNMOUNT ---
  useEffect(() => {
    return () => { abortStreamRef.current?.abort(); };
  }, []);

  // --- CLOSE OVERLAYS WITH ESCAPE ---
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (deleteConfirmId) {
        setDeleteConfirmId(null);
        return;
      }
      if (showImageModal && !imageGenerating) {
        setShowImageModal(false);
        return;
      }
      if (showPersonaModal && !savingPersona) {
        setShowPersonaModal(false);
        return;
      }
      if (mobileSidebarOpen) {
        setMobileSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteConfirmId, showImageModal, imageGenerating, showPersonaModal, savingPersona, mobileSidebarOpen]);

  // --- AUTO-SCROLL (follow tokens only when the user is near the bottom) ---
  const handleMessagesScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distance < 120;
  };

  useEffect(() => {
    const count = messages.length;
    const previousCount = prevMessageCountRef.current;
    const chatChanged = prevChatIdRef.current !== chatId;
    prevMessageCountRef.current = count;
    prevChatIdRef.current = chatId;

    if (chatChanged) {
      isNearBottomRef.current = true;
      requestAnimationFrame(() => {
        const el = scrollContainerRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
      return;
    }

    const lastRole = messages[messages.length - 1]?.role;
    const userJustSent = count > previousCount && lastRole === "user";
    const assistantStarted = count > previousCount && lastRole === "assistant";

    if (userJustSent) {
      isNearBottomRef.current = true;
    }
    if (!isNearBottomRef.current) return;

    if (userJustSent || assistantStarted) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    } else if (loading && count === previousCount) {
      // Streaming token update: jump to the bottom without queuing smooth animations.
      const el = scrollContainerRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [messages, chatId, loading]);

  // --- STREAMING CORE (send / edit / regenerate) ---
  type StreamMode = "send" | "edit" | "regenerate";

  const runStream = async ({
    mode,
    message,
    editMessageId,
    previousMessages,
    optimisticMessages,
  }: {
    mode: StreamMode;
    message?: string;
    editMessageId?: string;
    previousMessages: Message[];
    optimisticMessages: Message[];
  }) => {
    setLoading(true);
    setIsStreamingText(false);

    const controller = new AbortController();
    abortStreamRef.current = controller;
    let streamedChatId = chatId;
    let metaReceived = false;
    let receivedAny = false;
    let streamErrored = false;
    let streamedContent = "";
    let streamedModelId = selectedModel;
    let streamedSources: DocumentSource[] = [];
    let streamedUserMessageId: string | undefined;
    let streamedAssistantMessageId: string | undefined;
    let streamedTitle: string | undefined;

    try {
      const makeRequest = (authToken: string | null) =>
        fetch(`${API_BASE_URL}/chat/stream`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({
            ...(mode === "regenerate" ? { regenerate: true } : { message }),
            ...(mode === "edit" && editMessageId ? { editMessageId } : {}),
            chatId: streamedChatId,
            model: selectedModel,
            persona: selectedPersona,
            ...(selectedPersona === "custom" ? { systemPrompt: customPrompt.trim() } : {}),
          }),
          signal: controller.signal,
        });

      let response = await makeRequest(useAuthStore.getState().token);
      if (response.status === 401) {
        const newToken = await refreshSession();
        if (newToken) response = await makeRequest(newToken);
      }

      if (!response.ok) {
        let errorMessage = "Neural link failed. Please try again.";
        try {
          const body = await response.json();
          if (body?.message) errorMessage = body.message;
        } catch {
          // Ignore non-JSON error bodies
        }
        throw new Error(errorMessage);
      }

      await consumeSse(response, (event) => {
        if (event.type === "meta" && event.chatId) {
          streamedChatId = event.chatId;
          metaReceived = true;
          if (event.model) streamedModelId = event.model;
          streamedSources = Array.isArray(event.sources) ? event.sources : [];
          streamedUserMessageId = event.userMessageId;
          const newChatId = event.chatId;
          setChatId(newChatId);
          if (event.userMessageId) {
            const userMessageId = event.userMessageId;
            setMessages((prev) => {
              const next = [...prev];
              for (let i = next.length - 1; i >= 0; i--) {
                if (next[i].role === "user" && !next[i]._id) {
                  next[i] = { ...next[i], _id: userMessageId };
                  break;
                }
              }
              return next;
            });
          }
          setChatHistory((prev) => {
            const existing = prev.find((c) => c._id === newChatId);
            if (existing) {
              return prev.map((c) =>
                c._id === newChatId
                  ? { ...c, modelId: selectedModel, persona: selectedPersona }
                  : c
              );
            }
            const initialText = (message || "New Conversation").trim();
            const newChat: Chat = {
              _id: newChatId,
              title: initialText.length > 60 ? initialText.slice(0, 57) + "..." : initialText,
              messages: [],
              modelId: selectedModel,
              persona: selectedPersona,
              systemPrompt: selectedPersona === "custom" ? customPrompt.trim() : "",
            };
            return [newChat, ...prev];
          });
        } else if (event.type === "delta" && event.content) {
          const delta = event.content;
          receivedAny = true;
          streamedContent += delta;
          if (event.model) streamedModelId = event.model;
          setMessages((prev) => {
            const next = [...prev];
            const last = next[next.length - 1];
            if (last && last.role === "assistant") {
              next[next.length - 1] = {
                ...last,
                content: last.content + delta,
                ...(last.sources?.length || streamedSources.length === 0
                  ? {}
                  : { sources: streamedSources }),
              };
            } else {
              next.push({
                role: "assistant",
                content: delta,
                modelId: streamedModelId,
                ...(streamedSources.length > 0 ? { sources: streamedSources } : {}),
              });
            }
            return next;
          });
          setIsStreamingText(true);
        } else if (event.type === "done") {
          streamedAssistantMessageId = event.assistantMessageId;
          streamedTitle = event.title;
          if (event.energy !== undefined) {
            useAuthStore.getState().updateEnergy(event.energy);
          }
          if (event.assistantMessageId) {
            const assistantMessageId = event.assistantMessageId;
            setMessages((prev) => {
              const next = [...prev];
              const last = next[next.length - 1];
              if (last && last.role === "assistant") {
                next[next.length - 1] = { ...last, _id: assistantMessageId };
              }
              return next;
            });
          }
          if (event.title) {
            const updatedTitle = event.title;
            const targetChatId = streamedChatId;
            setChatHistory((prev) =>
              prev.map((c) => (c._id === targetChatId ? { ...c, title: updatedTitle } : c))
            );
          }
        } else if (event.type === "error") {
          streamErrored = true;
          toast.error(event.message || "Atlas ran into an error while responding.");
        }
      });

      if (!receivedAny && !streamErrored && !controller.signal.aborted) {
        toast.error("The connection closed before Atlas responded.");
      }
    } catch (error: unknown) {
      const streamError = error as { name?: string; message?: string };
      if (streamError?.name === "AbortError") {
        // User stopped generation; keep whatever was streamed so far.
      } else {
        console.error("Chat request failed:", error);
        toast.error(streamError?.message || "Neural link failed. Please try again.");
        if (!receivedAny) {
          setMessages(previousMessages);
          if (mode === "send" && message) {
            setInput((current) => (current ? current : message));
          }
        }
      }
    } finally {
      if (abortStreamRef.current === controller) {
        abortStreamRef.current = null;
      }
      if (streamedChatId && metaReceived) {
        const assistantMessage: Message | null = streamedContent
          ? {
              _id: streamedAssistantMessageId,
              role: "assistant",
              content: streamedContent,
              modelId: streamedModelId,
              ...(streamedSources.length > 0 ? { sources: streamedSources } : {}),
            }
          : null;
        const finalMessages: Message[] = optimisticMessages.map((entry) =>
          entry.role === "user" && !entry._id && streamedUserMessageId
            ? { ...entry, _id: streamedUserMessageId }
            : entry
        );
        if (assistantMessage) finalMessages.push(assistantMessage);
        setChatHistory((prev) => {
          const existing = prev.find((c) => c._id === streamedChatId);
          if (!existing) return prev;
          const updated: Chat = {
            ...existing,
            modelId: selectedModel,
            persona: selectedPersona,
            title: streamedTitle || existing.title,
            messages: finalMessages,
          };
          return [updated, ...prev.filter((c) => c._id !== streamedChatId)];
        });
      }
      setLoading(false);
      setIsStreamingText(false);
    }
  };

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || loading) return;

    if (selectedPersona === "custom" && !customPrompt.trim()) {
      setPersonaPick("custom");
      setPersonaDraft("");
      setShowPersonaModal(true);
      toast.error("Add custom instructions for the Custom persona.");
      return;
    }

    const previousMessages = messages;
    const userMessage: Message = { role: "user", content: trimmed };
    const optimisticMessages = [...previousMessages, userMessage];
    setMessages(optimisticMessages);
    setInput("");
    setEditingMessageId(null);
    await runStream({
      mode: "send",
      message: trimmed,
      previousMessages,
      optimisticMessages,
    });
  };

  const handleRegenerate = async () => {
    if (loading || !chatId) return;
    let lastAssistantIndex = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") {
        lastAssistantIndex = i;
        break;
      }
    }
    if (lastAssistantIndex < 0) {
      toast.error("Nothing to regenerate yet.");
      return;
    }
    const previousMessages = messages;
    const optimisticMessages = messages.slice(0, lastAssistantIndex);
    setMessages(optimisticMessages);
    setEditingMessageId(null);
    await runStream({ mode: "regenerate", previousMessages, optimisticMessages });
  };

  const handleEditSubmit = async (msg: Message) => {
    const trimmed = editDraft.trim();
    if (!trimmed || loading) return;
    if (!msg._id) {
      toast.error("This message can't be edited yet. Reload the chat and try again.");
      return;
    }
    if (trimmed.length > 20000) {
      toast.error("Message is too long (maximum 20,000 characters).");
      return;
    }
    const editIndex = messages.findIndex((entry) => entry._id === msg._id);
    if (editIndex < 0) {
      toast.error("Message not found.");
      return;
    }
    const previousMessages = messages;
    const optimisticMessages: Message[] = [
      ...messages.slice(0, editIndex),
      { role: "user", content: trimmed },
    ];
    setMessages(optimisticMessages);
    setEditingMessageId(null);
    setEditDraft("");
    await runStream({
      mode: "edit",
      message: trimmed,
      editMessageId: msg._id,
      previousMessages,
      optimisticMessages,
    });
  };

  const handleStopStreaming = () => {
    abortStreamRef.current?.abort();
  };

  // --- MODEL & PERSONA HANDLERS ---
  const persistChatSettings = async (settings: {
    model?: string;
    persona?: string;
    systemPrompt?: string;
  }) => {
    if (!chatId) return;
    try {
      await api.patch(`/chat/${chatId}/settings`, settings);
    } catch {
      // Non-fatal: settings are also saved with the next message.
    }
  };

  const handleModelChange = (modelId: string) => {
    setSelectedModel(modelId);
    setChatHistory((prev) =>
      prev.map((c) => (c._id === chatId ? { ...c, modelId } : c))
    );
    persistChatSettings({ model: modelId });
  };

  const openPersonaModal = () => {
    setPersonaPick(selectedPersona);
    setPersonaDraft(selectedPersona === "custom" ? customPrompt : "");
    setShowPersonaModal(true);
  };

  const handleSavePersona = async () => {
    if (personaPick === "custom" && !personaDraft.trim()) {
      toast.error("Please enter custom instructions.");
      return;
    }
    setSavingPersona(true);
    const nextPrompt = personaPick === "custom" ? personaDraft.trim() : customPrompt;
    try {
      setSelectedPersona(personaPick);
      if (personaPick === "custom") setCustomPrompt(nextPrompt);
      setChatHistory((prev) =>
        prev.map((c) =>
          c._id === chatId
            ? { ...c, persona: personaPick, systemPrompt: personaPick === "custom" ? nextPrompt : c.systemPrompt }
            : c
        )
      );
      await persistChatSettings({
        persona: personaPick,
        ...(personaPick === "custom" ? { systemPrompt: nextPrompt } : {}),
      });
      setShowPersonaModal(false);
      toast.success("Persona updated.");
    } finally {
      setSavingPersona(false);
    }
  };

  // --- IMAGE GENERATION HANDLER ---
  const handleGenerateImage = async () => {
    const prompt = imagePrompt.trim();
    if (!prompt || imageGenerating) return;

    setImageGenerating(true);
    try {
      const res = await api.post("/images/generate", {
        prompt,
        size: imageSize,
        quality: imageQuality,
      });

      let imageUrl = "";
      let energy: number | undefined = res.data.energy;
      const queuedJob = res.data?.data as { jobId?: string } | string | undefined;

      if (res.status === 202 && queuedJob && typeof queuedJob === "object" && queuedJob.jobId) {
        const jobId = queuedJob.jobId;
        const deadline = Date.now() + 180000;
        let finished = false;
        while (Date.now() < deadline) {
          await sleep(2000);
          const statusRes = await api.get(`/images/jobs/${jobId}`);
          const job = statusRes.data?.data as JobStatusResponse | undefined;
          if (!job) continue;
          if (job.state === "completed" && job.result?.imageUrl) {
            imageUrl = job.result.imageUrl;
            energy = job.result.energy ?? energy;
            finished = true;
            break;
          }
          if (job.state === "failed") {
            throw new Error(job.error || "Image generation failed.");
          }
        }
        if (!finished) {
          throw new Error("Image generation timed out. Please try again.");
        }
      } else {
        imageUrl = typeof res.data.data === "string" ? res.data.data : "";
      }

      if (!imageUrl) {
        throw new Error("Image generation did not return an image.");
      }

      const userMsg: Message = { role: "user", content: prompt };
      const imageMsg: Message = { role: "assistant", content: "Generated image", type: "image", imageUrl };

      setMessages((prev) => [...prev, userMsg, imageMsg]);

      // Save image messages to backend; creates a chat automatically if this is the first message.
      let savedChat: Chat | null = null;
      try {
        const saveRes = await api.post("/chat/save-image", {
          prompt,
          imageUrl,
          ...(chatId ? { chatId } : {}),
        });
        savedChat = saveRes.data?.data ?? null;
      } catch (saveError) {
        console.error("Failed to save image to chat:", saveError);
        toast.error("Image generated, but could not be saved to chat history.");
      }

      if (savedChat) {
        const saved = savedChat;
        const savedId = saved._id;
        const wasNewChat = !chatId;
        if (wasNewChat) setChatId(savedId);
        setChatHistory((prev) => {
          const existing = prev.find((c) => c._id === savedId);
          const updated: Chat = {
            ...saved,
            _id: savedId,
            modelId: wasNewChat ? selectedModel : existing?.modelId ?? selectedModel,
            persona: wasNewChat ? selectedPersona : existing?.persona ?? selectedPersona,
            messages: saved.messages ?? [],
          };
          return [updated, ...prev.filter((c) => c._id !== savedId)];
        });
        if (wasNewChat) {
          void api.patch(`/chat/${savedId}/settings`, {
            model: selectedModel,
            persona: selectedPersona,
            ...(selectedPersona === "custom" ? { systemPrompt: customPrompt.trim() } : {}),
          }).catch(() => {});
        }
      }

      if (energy !== undefined) {
        useAuthStore.getState().updateEnergy(energy);
      }

      setShowImageModal(false);
      setImagePrompt("");
      toast.success("Image generated successfully");
    } catch (error: unknown) {
      const apiError = error as { response?: { data?: { message?: string } } };
      toast.error(apiError.response?.data?.message || "Failed to generate image");
    } finally {
      setImageGenerating(false);
    }
  };

  // --- DOCUMENT UPLOAD / DELETE HANDLERS (RAG) ---
  const handleDocumentFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || uploadingDocument) return;

    if (file.size > MAX_DOCUMENT_BYTES) {
      toast.error("File is too large. Maximum size is 10 MB.");
      return;
    }

    setUploadingDocument(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      if (chatId) formData.append("chatId", chatId);

      const res = await api.post("/documents", formData);
      const uploaded = res.data?.data as UploadedDocument | undefined;
      if (uploaded) {
        setDocuments((prev) => [uploaded, ...prev.filter((doc) => doc._id !== uploaded._id)]);
        if (res.status === 202 || uploaded.status === "processing") {
          toast.success(`"${uploaded.filename}" uploaded — indexing in the background.`);
          void pollDocumentJob(uploaded._id);
        } else {
          toast.success(`"${uploaded.filename}" indexed — ask anything about it.`);
        }
      }
    } catch (error: unknown) {
      toast.error(getRequestErrorMessage(error, "Failed to upload document."));
    } finally {
      setUploadingDocument(false);
    }
  };

  const pollDocumentJob = async (jobId: string) => {
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      await sleep(1500);
      try {
        const statusRes = await api.get(`/documents/jobs/${jobId}`);
        const job = statusRes.data?.data as JobStatusResponse | undefined;
        if (!job) continue;
        if (job.state === "completed" && job.result) {
          const result = job.result;
          setDocuments((prev) =>
            prev.map((doc) =>
              doc._id === jobId
                ? {
                    ...doc,
                    _id: result.documentId || doc._id,
                    filename: result.filename || doc.filename,
                    title: result.filename || doc.title,
                    chunkCount: result.chunkCount ?? doc.chunkCount,
                    status: "ready",
                  }
                : doc
            )
          );
          toast.success(`"${result.filename || "Document"}" indexed — ask anything about it.`);
          return;
        }
        if (job.state === "failed") {
          setDocuments((prev) => prev.filter((doc) => doc._id !== jobId));
          toast.error(job.error || "Document indexing failed.");
          return;
        }
      } catch {
        // Keep polling until the deadline if a status request fails transiently.
      }
    }
    setDocuments((prev) =>
      prev.map((doc) => (doc._id === jobId ? { ...doc, status: "failed" } : doc))
    );
    toast.error("Document indexing timed out.");
  };

  const handleDeleteDocument = async (documentId: string) => {
    if (deletingDocumentId) return;
    setDeletingDocumentId(documentId);
    try {
      await api.delete(`/documents/${documentId}`);
      setDocuments((prev) => prev.filter((doc) => doc._id !== documentId));
      toast.success("Document removed.");
    } catch (error: unknown) {
      toast.error(getRequestErrorMessage(error, "Failed to remove document."));
    } finally {
      setDeletingDocumentId(null);
    }
  };

  // --- KEYBOARD HANDLER ---
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // --- IMAGE MODAL KEYBOARD HANDLER ---
  const handleImageKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleGenerateImage();
    }
  };

  // --- NEW CHAT ---
  const handleNewChat = useCallback(() => {
    abortStreamRef.current?.abort();
    setMessages([]);
    setChatId(null);
    setInput("");
    setEditingMessageId(null);
    setEditDraft("");
    setShowExportMenu(false);
    setMobileSidebarOpen(false);
  }, []);

  // --- SELECT CHAT ---
  const handleSelectChat = (chat: Chat) => {
    abortStreamRef.current?.abort();
    setMessages(chat.messages);
    setChatId(chat._id);
    setSelectedModel(chat.modelId || DEFAULT_MODEL_ID);
    setSelectedPersona(chat.persona || DEFAULT_PERSONA_ID);
    setCustomPrompt(chat.systemPrompt || "");
    setEditingMessageId(null);
    setEditDraft("");
    setMobileSidebarOpen(false);
  };

  // --- KEYBOARD SHORTCUTS ---
  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (!event.metaKey && !event.ctrlKey) return;
      const key = event.key.toLowerCase();

      if (key === "k") {
        event.preventDefault();
        if (window.matchMedia("(min-width: 768px)").matches) {
          setIsCollapsed(false);
          requestAnimationFrame(() => searchInputRef.current?.focus());
        } else {
          setMobileSidebarOpen(true);
          window.setTimeout(() => mobileSearchInputRef.current?.focus(), 180);
        }
      } else if (key === "/") {
        event.preventDefault();
        composerRef.current?.focus();
      } else if (event.shiftKey && key === "o") {
        event.preventDefault();
        handleNewChat();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [handleNewChat]);

  // --- EXPORT CONVERSATION ---
  const currentChat = chatHistory.find((chat) => chat._id === chatId);
  const exportTitle =
    currentChat?.title ||
    messages.find((m) => m.role === "user")?.content.slice(0, 50) ||
    "Atlas conversation";

  const handleExport = (format: "markdown" | "json") => {
    setShowExportMenu(false);
    if (messages.length === 0) {
      toast.error("Nothing to export yet.");
      return;
    }
    const baseName = sanitizeFileTitle(exportTitle);
    if (format === "json") {
      const payload = {
        title: exportTitle,
        exportedAt: new Date().toISOString(),
        chatId,
        modelId: selectedModel,
        persona: selectedPersona,
        messages: messages.map((message) => ({
          role: message.role,
          content: message.content,
          type: message.type || "text",
          ...(message.imageUrl ? { imageUrl: message.imageUrl } : {}),
          ...(message.modelId ? { modelId: message.modelId } : {}),
          ...(message.sources?.length ? { sources: message.sources } : {}),
        })),
      };
      triggerDownload(
        `${baseName}.json`,
        JSON.stringify(payload, null, 2),
        "application/json"
      );
    } else {
      const lines: string[] = [
        `# ${exportTitle}`,
        "",
        `_Exported from Atlas on ${new Date().toLocaleString()}_`,
        "",
      ];
      for (const message of messages) {
        lines.push(message.role === "user" ? "## You" : "## Atlas", "");
        if (message.type === "image" && message.imageUrl) {
          lines.push(`![Generated image](${message.imageUrl})`);
        } else {
          lines.push(message.content);
        }
        if (message.role === "assistant" && message.sources?.length) {
          lines.push(
            "",
            `**Sources:** ${message.sources
              .map((source, index) => `[${index + 1}] ${source.title}`)
              .join(", ")}`
          );
        }
        lines.push("");
      }
      triggerDownload(`${baseName}.md`, lines.join("\n"), "text/markdown");
    }
    toast.success(`Exported as ${format === "json" ? "JSON" : "Markdown"}`);
  };

  // --- SEARCH CHATS ---
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredChats = normalizedSearch
    ? chatHistory.filter((chat) => {
        const title = (chat.title || "").toLowerCase();
        if (title.includes(normalizedSearch)) return true;
        return (chat.messages || []).some((message) =>
          (message.content || "").toLowerCase().includes(normalizedSearch)
        );
      })
    : chatHistory;

  // --- RENAME CHAT ---
  const handleRenameConfirm = async (id: string) => {
    const trimmed = renameTitle.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    try {
      const res = await api.put(`/chat/${id}`, { title: trimmed });
      setChatHistory((prev) =>
        prev.map((c) => (c._id === id ? { ...c, title: res.data.data.title } : c))
      );
      toast.success("Conversation renamed.");
    } catch {
      toast.error("Failed to rename conversation.");
    } finally {
      setRenamingId(null);
    }
  };

  const handleLogout = async () => {
    const refreshToken = useAuthStore.getState().refreshToken;
    await api.post("/auth/logout", { refreshToken }).catch(() => {});
    useAuthStore.getState().logout();
    router.push("/login");
  };

  // --- DELETE CHAT ---
  const handleDeleteChat = async (id: string) => {
    try {
      await api.delete(`/chat/${id}`);
      setChatHistory(prev => prev.filter(c => c._id !== id));
      if (chatId === id) handleNewChat();
      toast.success('Conversation deleted.');
    } catch {
      toast.error('Failed to delete conversation.');
    }
  };

  const confirmDelete = (id: string) => {
    setActiveMenuId(null);
    setDeleteConfirmId(id);
  };

  // --- SIDEBAR CONTENT (render helper; called directly so it is not re-created as a component) ---
  const renderSidebarContent = (isMobile = false) => (
    <>
      <div className="flex items-center gap-2.5 mb-6 px-2">
        <div className="w-8 h-8 rounded-full bg-foreground text-background flex items-center justify-center flex-shrink-0">
          <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: "'FILL' 1" }}>spa</span>
        </div>
        <div className="min-w-0">
          <h1 className="font-headline-sm text-[18px] text-foreground font-medium leading-tight truncate">Atlas</h1>
          <p className="font-label-sm text-[11px] text-on-surface-variant">Creative Partner</p>
        </div>
        {isMobile && (
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            aria-label="Close sidebar"
            className="ml-auto p-1 text-on-surface-variant hover:text-foreground transition-colors"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        )}
      </div>

      <button
        onClick={handleNewChat}
        className="w-full mb-6 py-2.5 px-3 bg-foreground text-background rounded-xl font-label-md text-sm flex items-center justify-center gap-2 hover:bg-foreground/90 transition-all duration-300 shadow-sm"
      >
        <span className="material-symbols-outlined text-[20px]">add_box</span>
        New Chat
        <span className="hidden lg:inline text-[9px] font-normal opacity-40 ml-auto">Ctrl+Shift+O</span>
      </button>

      <div className="relative mb-4">
        <span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-[16px] text-on-surface-variant/50 pointer-events-none">search</span>
        <input
          ref={isMobile ? mobileSearchInputRef : searchInputRef}
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search chats (Ctrl+K)"
          aria-label="Search conversations"
          className="w-full bg-background/60 border border-border rounded-lg pl-8 pr-7 py-1.5 text-[12px] text-on-surface placeholder:text-on-surface-variant/50 outline-none focus:border-foreground/30 focus:ring-1 focus:ring-foreground/10"
        />
        {searchQuery && (
          <button
            type="button"
            aria-label="Clear search"
            title="Clear search"
            onClick={() => setSearchQuery("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-variant/60 hover:text-foreground"
          >
            <span className="material-symbols-outlined text-[15px]">close</span>
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto pr-2 flex flex-col gap-1">
        <div className="flex items-center justify-between px-2 mb-1.5">
          <p className="font-label-sm text-[11px] text-outline uppercase tracking-wider">History</p>
          {normalizedSearch && (
            <span className="text-[10px] text-on-surface-variant/50">
              {filteredChats.length} match{filteredChats.length === 1 ? "" : "es"}
            </span>
          )}
        </div>
        {filteredChats.length === 0 && loadingHistory && (
          <div className="flex items-center gap-2 px-2 py-3">
            <span className="w-1.5 h-1.5 rounded-full bg-foreground/30 animate-bounce [animation-delay:0ms]" />
            <span className="w-1.5 h-1.5 rounded-full bg-foreground/30 animate-bounce [animation-delay:150ms]" />
            <span className="w-1.5 h-1.5 rounded-full bg-foreground/30 animate-bounce [animation-delay:300ms]" />
          </div>
        )}
        {filteredChats.length === 0 && !loadingHistory && (
          <p className="px-2 text-[12px] text-on-surface-variant/50 italic">
            {chatHistory.length === 0 ? "No conversations yet." : "No matching conversations."}
          </p>
        )}
        {filteredChats.map((chat) => (
          <div
            key={chat._id}
            role="button"
            tabIndex={renamingId === chat._id ? -1 : 0}
            aria-current={chatId === chat._id ? "true" : undefined}
            className={`group relative flex items-center gap-2 px-2.5 py-1.5 rounded-lg transition-all duration-200 cursor-pointer focus-visible:ring-2 focus-visible:ring-foreground/30 outline-none ${
              chatId === chat._id
                ? "bg-surface-container-high/50 text-on-surface"
                : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
            }`}
            onClick={() => {
              if (renamingId !== chat._id) {
                handleSelectChat(chat);
              }
            }}
            onKeyDown={(e) => {
              if (renamingId === chat._id || e.target !== e.currentTarget) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleSelectChat(chat);
              }
            }}
          >
            <span className="material-symbols-outlined text-[16px] flex-shrink-0">chat_bubble_outline</span>

            {renamingId === chat._id ? (
              <input
                type="text"
                aria-label="Conversation title"
                value={renameTitle}
                onChange={(e) => setRenameTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleRenameConfirm(chat._id);
                  if (e.key === "Escape") setRenamingId(null);
                }}
                onBlur={() => handleRenameConfirm(chat._id)}
                className="bg-background border border-outline/35 rounded px-1.5 py-0.5 text-[11px] w-full text-on-surface outline-none focus:border-foreground focus:ring-1 focus:ring-foreground/10"
                autoFocus
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <>
                <span className="truncate text-[12px] flex-1">
                  {chat.title || chat.messages[0]?.content.slice(0, 26) || "New Conversation"}
                </span>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(activeMenuId === chat._id ? null : chat._id);
                  }}
                  title="Options"
                  aria-label={`Options for ${chat.title || "conversation"}`}
                  aria-haspopup="menu"
                  aria-expanded={activeMenuId === chat._id}
                  className="flex-shrink-0 p-1.5 md:p-0.5 rounded-md transition-all duration-200 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 opacity-100 text-on-surface-variant hover:text-foreground hover:bg-background/60"
                >
                  <span className="material-symbols-outlined text-[15px] font-bold">more_horiz</span>
                </button>

                {activeMenuId === chat._id && (
                  <div
                    role="menu"
                    className="absolute right-1 top-8 z-50 min-w-[130px] bg-background/80 backdrop-blur-xl border border-border shadow-[0_8px_30px_-8px_rgba(27,48,34,0.12)] rounded-xl py-1 flex flex-col"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setRenamingId(chat._id);
                        setRenameTitle(chat.title || chat.messages[0]?.content || "New Conversation");
                        setActiveMenuId(null);
                      }}
                      className="flex items-center gap-2 px-3 py-2 text-[12px] text-on-surface hover:bg-foreground/5 transition-colors w-full text-left font-medium rounded-lg"
                    >
                      <span className="material-symbols-outlined text-[15px] text-on-surface-variant">edit</span>
                      Rename
                    </button>
                    <div className="h-px bg-outline/10 mx-2" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => confirmDelete(chat._id)}
                      className="flex items-center gap-2 px-3 py-2 text-[12px] text-red-600 hover:bg-red-50 transition-colors w-full text-left font-medium rounded-lg"
                    >
                      <span className="material-symbols-outlined text-[15px]">delete</span>
                      Delete
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        ))}

        {hasMoreHistory && (
          <button
            onClick={(e) => { e.stopPropagation(); loadMoreHistory(); }}
            disabled={loadingHistory}
            className="w-full py-2 text-[11px] text-on-surface-variant/60 hover:text-foreground transition-colors font-medium disabled:opacity-40"
          >
            {loadingHistory ? "Loading..." : "Load more"}
          </button>
        )}
      </div>

      <div className="mt-auto pt-2 px-2 flex flex-col gap-0.5">
        <Link
          href="/gallery"
          onClick={() => isMobile && setMobileSidebarOpen(false)}
          className="group flex items-center gap-2 px-3 py-2 rounded-lg text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-all duration-300 text-sm"
        >
          <span className="material-symbols-outlined text-outline group-hover:text-foreground text-[20px]">auto_awesome</span>
          Gallery
        </Link>
        <Link
          href="/settings"
          onClick={() => isMobile && setMobileSidebarOpen(false)}
          className="group flex items-center gap-2 px-3 py-2 rounded-lg text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-all duration-300 text-sm"
        >
          <span className="material-symbols-outlined text-outline group-hover:text-foreground text-[20px]">settings</span>
          Settings
        </Link>
      </div>

      <div className="mt-auto pt-4 border-t border-border flex flex-col gap-1">
        <div className="flex items-center gap-2 px-3 py-2">
          <div className="w-7 h-7 rounded-full bg-foreground/10 flex items-center justify-center flex-shrink-0">
            <span className="material-symbols-outlined text-[16px] text-foreground">person</span>
          </div>
          <span className="font-label-md text-[13px] text-on-surface truncate">{user?.name || "Architect"}</span>
        </div>
        <Link
          href="/pricing"
          onClick={() => isMobile && setMobileSidebarOpen(false)}
          className="mt-2 w-full py-2 border border-border text-foreground rounded-lg font-label-md text-sm hover:bg-foreground hover:text-background transition-colors text-center block"
        >
          Upgrade Pro
        </Link>
      </div>
    </>
  );

  // --- LOADING STATE (before auth check or initial history fetch) ---
  const initialLoading = !authReady || (!!user && !historyLoaded);

  if (initialLoading) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-gradient-to-br from-surface-bright to-tertiary-fixed">
        <div className="text-center">
          <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-foreground flex items-center justify-center animate-pulse">
            <span className="material-symbols-outlined text-background text-3xl" style={{ fontVariationSettings: "'FILL' 1" }}>spa</span>
          </div>
          <h2 className="font-headline-sm text-xl text-foreground font-medium">Loading Atlas...</h2>
        </div>
      </div>
    );
  }

  const activeModel = models.find((m) => m.id === selectedModel) || models[0];
  const activeModelLabel = activeModel?.label || "Llama 3.3 70B";
  const activeModelProvider = activeModel?.provider === "openai" ? "OpenAI" : "Groq";
  const activePersona = personas.find((p) => p.id === selectedPersona) || personas[0];

  // --- RENDER ---
  return (
    <div className="fixed inset-0 z-50 flex overflow-hidden antialiased bg-gradient-to-br from-surface-bright to-tertiary-fixed text-on-background">
      <Toaster position="top-center" />

      {/* ========== MOBILE SIDEBAR OVERLAY ========== */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-sm md:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      {/* ========== MOBILE SIDEBAR DRAWER ========== */}
      <div
        className={`fixed inset-y-0 left-0 z-[70] w-72 bg-tertiary-fixed/95 backdrop-blur-xl shadow-2xl flex flex-col p-4 transition-transform duration-300 ease-out md:hidden ${
          mobileSidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
        style={{ paddingTop: "calc(1rem + env(safe-area-inset-top, 0px))", paddingBottom: "calc(1rem + env(safe-area-inset-bottom, 0px))" }}
      >
        {renderSidebarContent(true)}
      </div>

      {/* ========== DESKTOP SIDEBAR ========== */}
      <nav
        className={`hidden md:flex flex-col h-full z-40 bg-tertiary-fixed/40 backdrop-blur-xl border-r border-border shadow-[0_10px_40px_-10px_rgba(27,48,34,0.08)] flex-shrink-0 relative ${
          isResizing ? "" : "transition-all duration-300"
        }`}
        style={{
          width: isCollapsed ? 0 : sidebarWidth,
          paddingLeft: isCollapsed ? 0 : "12px",
          paddingRight: isCollapsed ? 0 : "12px",
          paddingTop: isCollapsed ? 0 : "20px",
          paddingBottom: isCollapsed ? 0 : "20px",
          opacity: isCollapsed ? 0 : 1,
          overflow: "hidden",
        }}
      >
        {renderSidebarContent(false)}
      </nav>

      {/* Resizer Handle */}
      {!isCollapsed && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          title="Drag to resize, double-click to collapse"
          onMouseDown={startResizing}
          onDoubleClick={() => setIsCollapsed(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              setSidebarWidth((w) => Math.max(MIN_SIDEBAR_WIDTH, w - 16));
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              setSidebarWidth((w) => Math.min(MAX_SIDEBAR_WIDTH, w + 16));
            } else if (e.key === "Enter") {
              e.preventDefault();
              setIsCollapsed(true);
            }
          }}
          className="hidden md:block w-1.5 h-full cursor-col-resize hover:bg-foreground/5 active:bg-foreground/10 focus-visible:bg-foreground/10 z-50 flex-shrink-0 relative group"
          style={{ marginLeft: "-3px" }}
        >
          <div
            className={`absolute inset-y-0 left-1/2 -translate-x-1/2 w-[1px] transition-colors h-full ${
              isResizing ? "bg-foreground/40" : "bg-foreground/10 group-hover:bg-foreground/20"
            }`}
          />
        </div>
      )}

      {/* ========== MAIN AREA ========== */}
      <main className="flex-1 flex flex-col h-full relative overflow-hidden">

        {/* Top Bar — Desktop */}
        <div className="hidden md:flex sticky top-0 z-30 justify-between items-center w-full h-16 px-8 bg-surface/60 backdrop-blur-xl border-b border-border shadow-sm flex-shrink-0">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setIsCollapsed(!isCollapsed)}
              className="p-1.5 text-on-surface-variant hover:text-foreground hover:bg-surface-container-high rounded-lg transition-all flex items-center justify-center"
              title={isCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
              aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!isCollapsed}
            >
              <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: "'FILL' 0" }}>
                {isCollapsed ? "menu" : "menu_open"}
              </span>
            </button>
            <span className="text-foreground font-semibold border-b-2 border-foreground pb-1 font-label-md text-label-md">Chat</span>
          </div>
          <div className="flex items-center gap-3">
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setShowExportMenu((prev) => !prev)}
                disabled={messages.length === 0}
                aria-haspopup="menu"
                aria-expanded={showExportMenu}
                title="Export conversation"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border bg-background/60 text-[12px] font-medium text-on-surface-variant hover:text-foreground hover:border-foreground/30 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span className="material-symbols-outlined text-[17px]">download</span>
                Export
              </button>
              {showExportMenu && (
                <div
                  role="menu"
                  className="absolute right-0 top-10 z-50 min-w-[180px] bg-background/95 backdrop-blur-xl border border-border shadow-[0_12px_30px_-10px_rgba(27,48,34,0.18)] rounded-xl py-1 flex flex-col"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleExport("markdown")}
                    className="flex items-center gap-2 px-3 py-2 text-[12px] text-on-surface hover:bg-foreground/5 transition-colors w-full text-left font-medium rounded-lg"
                  >
                    <span className="material-symbols-outlined text-[16px] text-on-surface-variant">description</span>
                    Export as Markdown
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleExport("json")}
                    className="flex items-center gap-2 px-3 py-2 text-[12px] text-on-surface hover:bg-foreground/5 transition-colors w-full text-left font-medium rounded-lg"
                  >
                    <span className="material-symbols-outlined text-[16px] text-on-surface-variant">data_object</span>
                    Export as JSON
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="text-on-surface-variant hover:text-foreground transition-colors font-label-sm text-[13px] flex items-center gap-1"
            >
              <span className="material-symbols-outlined text-[18px]">logout</span>
              Logout
            </button>
          </div>
        </div>

        {/* Top Bar — Mobile */}
        <div className="md:hidden sticky top-0 z-30 flex items-center justify-between w-full min-h-14 px-4 bg-surface/80 backdrop-blur-xl border-b border-border shadow-sm flex-shrink-0"
          style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}>
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            aria-label="Open sidebar"
            className="p-2 text-on-surface-variant hover:text-foreground hover:bg-surface-container-high rounded-lg transition-all"
          >
            <span className="material-symbols-outlined text-[22px]">menu</span>
          </button>
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-full bg-foreground text-background flex items-center justify-center">
              <span className="material-symbols-outlined text-[14px]" style={{ fontVariationSettings: "'FILL' 1" }}>spa</span>
            </div>
            <span className="text-foreground font-semibold font-label-md text-label-md">Atlas</span>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            aria-label="Logout"
            title="Logout"
            className="p-2 text-on-surface-variant hover:text-foreground transition-colors"
          >
            <span className="material-symbols-outlined text-[22px]">logout</span>
          </button>
        </div>

        {/* ========== MESSAGES AREA ========== */}
        <div
          ref={scrollContainerRef}
          onScroll={handleMessagesScroll}
          className="flex-1 overflow-y-auto w-full flex flex-col"
        >
          <div className="p-3 md:p-8 flex-1 flex flex-col gap-4 max-w-2xl mx-auto w-full">

          {/* VERIFICATION BANNER */}
          {user && !user.isVerified && (
            <div className="flex items-center gap-3 px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[12px] text-amber-800">
              <span className="material-symbols-outlined text-amber-600 text-[18px] flex-shrink-0">mail_outline</span>
              <p className="flex-1">Please verify your email. <span className="text-amber-600/70">Check your inbox.</span></p>
              <button
                onClick={async () => {
                  try {
                    await api.post("/auth/resend-verification", { email: user.email });
                    toast.success("Verification email resent!");
                  } catch {
                    toast.error("Failed to resend");
                  }
                }}
                className="text-[11px] font-bold text-amber-700 underline hover:text-amber-900 transition-colors flex-shrink-0"
              >
                Resend
              </button>
            </div>
          )}

          {/* EMPTY STATE */}
          {messages.length === 0 && (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-12 md:py-20">
              <div className="w-14 h-14 md:w-16 md:h-16 rounded-full bg-foreground/5 flex items-center justify-center mb-3 md:mb-4">
                <span className="material-symbols-outlined text-[28px] md:text-[32px] text-foreground" style={{ fontVariationSettings: "'FILL' 1" }}>eco</span>
              </div>
              <h2 className="font-headline-sm text-[22px] md:text-[26px] text-foreground mb-2 leading-tight px-4">How can I assist today?</h2>
              <p className="font-body-md text-[14px] md:text-[15px] text-on-surface-variant mb-2 max-w-lg px-4">
                Powered by {activeModelLabel}
                {activeModel?.description ? ` - ${activeModel.description}` : "."}
              </p>
              <p className="text-[11px] md:text-[12px] text-on-surface-variant/60 mb-6 md:mb-8 max-w-md px-4">
                Attach a PDF, Markdown, TXT or code file below to chat with your own documents.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 md:gap-3 w-full px-2 md:px-0">
                {[
                  { icon: "code", title: "Explain JavaScript promises", prompt: "Explain JavaScript promises in simple terms with examples." },
                  { icon: "fitness_center", title: "Create a workout plan", prompt: "Create a 3-day beginner workout plan focusing on core strength." },
                  { icon: "edit_note", title: "Draft a professional email", prompt: "Help me write a professional follow-up email to a client." },
                  { icon: "self_improvement", title: "Guided breathing exercise", prompt: "Walk me through a 5-minute box breathing routine." },
                ].map((s) => (
                  <button
                    key={s.title}
                    type="button"
                    onClick={() => {
                      setInput(s.prompt);
                      composerRef.current?.focus();
                    }}
                    className="bg-background/50 backdrop-blur-[20px] border border-border shadow-[0_10px_40px_-10px_rgba(27,48,34,0.08)] p-3 md:p-4 rounded-2xl text-left hover:bg-background/70 transition-all duration-300 group flex flex-col gap-1.5"
                  >
                    <span className="material-symbols-outlined text-[18px] md:text-[20px] text-on-surface-variant group-hover:text-foreground transition-colors">{s.icon}</span>
                    <h3 className="font-label-md text-[13px] md:text-[14px] text-on-surface">{s.title}</h3>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* MESSAGE BUBBLES */}
          {messages.map((msg, index) => (
            <div
              key={index}
              className={`flex ${msg.role === "assistant" ? "flex-col" : "flex-row justify-end"} gap-1 md:gap-1.5`}
            >
              {msg.role === "assistant" && (
                <div className="flex items-center gap-2 px-1">
                  <div className="w-5 h-5 md:w-6 md:h-6 rounded-full bg-foreground text-background flex items-center justify-center flex-shrink-0">
                    <span className="material-symbols-outlined text-[10px] md:text-[12px]" style={{ fontVariationSettings: "'FILL' 1" }}>spa</span>
                  </div>
                  <span className="text-[11px] text-on-surface-variant/40 font-medium">
                    Atlas
                    {msg.modelId
                      ? ` · ${models.find((m) => m.id === msg.modelId)?.label || msg.modelId}`
                      : ""}
                  </span>
                </div>
              )}

              <div className={`flex flex-col ${msg.role === "user" ? "max-w-[90%] md:max-w-[80%] items-end" : "w-full"}`}>
                <div
                  className={`px-3 md:px-4 py-2.5 rounded-2xl font-body-md text-[13px] md:text-[14px] leading-relaxed ${
                    msg.role === "user"
                      ? "bg-foreground text-background"
                      : "bg-background/60 backdrop-blur-sm text-foreground border border-border"
                  }`}
                >
                  {msg.type === "image" && msg.imageUrl ? (
                    <div className="flex flex-col gap-2">
                      {/* eslint-disable-next-line @next/next/no-img-element -- generated images have varied dimensions and are clicked through directly */}
                      <img
                        src={msg.imageUrl}
                        alt="Generated image"
                        className="w-full max-w-sm rounded-xl shadow-md cursor-pointer hover:opacity-90 transition-opacity"
                        onClick={() => window.open(msg.imageUrl!, '_blank')}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] text-on-surface-variant/50 italic">Generated by Atlas</p>
                        <button
                          type="button"
                          aria-label="Download image"
                          title="Download image"
                          onClick={async (e) => {
                            e.stopPropagation();
                            try {
                              const res = await fetch(msg.imageUrl!);
                              const blob = await res.blob();
                              const a = document.createElement("a");
                              a.href = URL.createObjectURL(blob);
                              a.download = `Atlas-image-${Date.now()}.png`;
                              document.body.appendChild(a);
                              a.click();
                              document.body.removeChild(a);
                              URL.revokeObjectURL(a.href);
                              toast.success("Image downloaded");
                            } catch {
                              toast.error("Failed to download");
                            }
                          }}
                          className="p-1.5 text-on-surface-variant/40 hover:text-foreground transition-colors flex items-center gap-1 rounded-md"
                        >
                          <span className="material-symbols-outlined text-[16px]">download</span>
                        </button>
                      </div>
                    </div>
                  ) : msg.role === "assistant" ? (
                    <div className="text-[13px] md:text-[14px] leading-relaxed">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          code({ className, children, ...props }) {
                            const match = /language-(\w+)/.exec(className || '');
                            if (!match) {
                              return (
                                <code className="bg-foreground/5 text-foreground rounded px-1.5 py-0.5 text-[85%] font-mono" {...props}>
                                  {children}
                                </code>
                              );
                            }
                            const lang = match[1];
                            const codeText = String(children).replace(/\n$/, '');
                            return (
                              <div className="relative group/code my-3">
                                <div className="flex items-center justify-between px-4 py-1.5 bg-muted rounded-t-xl border-b border-border">
                                  <span className="text-[11px] text-muted-foreground/70 font-mono uppercase tracking-wider">{lang}</span>
                                  <button
                                    type="button"
                                    aria-label="Copy code"
                                    title="Copy code"
                                    onClick={() => {
                                      navigator.clipboard.writeText(codeText);
                                      toast.success("Code copied");
                                    }}
                                    className="md:opacity-0 md:group-hover/code:opacity-100 md:focus-visible:opacity-100 opacity-100 transition-opacity text-[11px] text-muted-foreground/60 hover:text-muted-foreground flex items-center gap-1"
                                  >
                                    <span className="material-symbols-outlined text-[14px]">content_copy</span>
                                    Copy code
                                  </button>
                                </div>
                                <pre className="rounded-t-none rounded-b-xl bg-muted text-foreground p-4 overflow-x-auto text-[13px] leading-relaxed">
                                  <code className={className} {...props}>{children}</code>
                                </pre>
                              </div>
                            );
                          }
                        }}
                      >
                        {msg.content}
                      </ReactMarkdown>
                      {loading && index === messages.length - 1 && (
                        <span className="inline-block w-1.5 h-4 rounded-sm bg-foreground/50 animate-pulse ml-0.5 align-middle" />
                      )}
                    </div>
                  ) : msg.role === "user" && msg._id && editingMessageId === msg._id ? (
                    <div className="flex flex-col gap-2 min-w-[220px]">
                      <textarea
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            void handleEditSubmit(msg);
                          }
                          if (e.key === "Escape") {
                            setEditingMessageId(null);
                            setEditDraft("");
                          }
                        }}
                        maxLength={20000}
                        rows={Math.min(6, Math.max(2, editDraft.split("\n").length))}
                        aria-label="Edit message"
                        autoFocus
                        className="w-full bg-transparent text-background placeholder:text-background/60 resize-none outline-none text-[13px] md:text-[14px] leading-relaxed"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMessageId(null);
                            setEditDraft("");
                          }}
                          className="px-2.5 py-1 rounded-lg text-[11px] text-background/70 hover:text-background hover:bg-background/10 transition-colors"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => { void handleEditSubmit(msg); }}
                          disabled={!editDraft.trim() || loading}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-background text-foreground hover:bg-background/90 transition-colors disabled:opacity-40"
                        >
                          Save &amp; resend
                        </button>
                      </div>
                    </div>
                  ) : (
                    <span className="whitespace-pre-wrap">{msg.content}</span>
                  )}
                </div>

                {msg.role === "assistant" && msg.sources && msg.sources.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <span className="text-[10px] uppercase tracking-wider text-on-surface-variant/50">
                      Sources
                    </span>
                    {msg.sources.map((source, sourceIndex) => (
                      <span
                        key={`${source.documentId}-${source.chunkIndex}-${sourceIndex}`}
                        title={source.snippet || source.filename || source.title}
                        className="inline-flex items-center gap-1 max-w-[220px] rounded-full border border-border bg-background/60 px-2 py-0.5 text-[10px] text-on-surface-variant"
                      >
                        <span className="material-symbols-outlined text-[12px]">description</span>
                        <span className="truncate">
                          [{sourceIndex + 1}] {source.title}
                        </span>
                      </span>
                    ))}
                  </div>
                )}

                {msg.type !== "image" &&
                  !(msg.role === "user" && editingMessageId === msg._id) && (
                    <div className="flex items-center mt-1 self-end gap-0.5">
                      {msg.role === "user" && msg._id && (
                        <button
                          type="button"
                          aria-label="Edit message"
                          title="Edit & resend (removes later messages)"
                          disabled={loading}
                          onClick={() => {
                            setEditingMessageId(msg._id!);
                            setEditDraft(msg.content);
                          }}
                          className="flex items-center p-1.5 rounded-md text-foreground/40 hover:text-foreground hover:bg-foreground/5 transition-all disabled:opacity-30"
                        >
                          <span className="material-symbols-outlined text-[15px]">edit</span>
                        </button>
                      )}
                      {msg.role === "assistant" && index === messages.length - 1 && chatId && (
                        <button
                          type="button"
                          aria-label="Regenerate response"
                          title="Regenerate response"
                          disabled={loading}
                          onClick={() => { void handleRegenerate(); }}
                          className="flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-medium text-foreground/50 hover:text-foreground hover:bg-foreground/5 transition-all disabled:opacity-30"
                        >
                          <span className="material-symbols-outlined text-[15px]">refresh</span>
                          Regenerate
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Copy message"
                        title="Copy text"
                        onClick={() => {
                          navigator.clipboard.writeText(msg.content);
                          toast.success("Copied to clipboard");
                        }}
                        className="flex items-center p-1.5 rounded-md text-foreground/40 hover:text-foreground hover:bg-foreground/5 transition-all"
                      >
                        <span className="material-symbols-outlined text-[15px]">content_copy</span>
                      </button>
                    </div>
                  )}
              </div>
            </div>
          ))}

          {/* LOADING INDICATOR */}
          {loading && !isStreamingText && (
            <div className="flex gap-2 md:gap-3 justify-start">
              <div className="w-7 h-7 md:w-8 md:h-8 rounded-full bg-foreground text-background flex items-center justify-center flex-shrink-0">
                <span className="material-symbols-outlined text-[14px] md:text-[16px]" style={{ fontVariationSettings: "'FILL' 1" }}>spa</span>
              </div>
              <div className="bg-white/60 backdrop-blur-sm border border-border rounded-2xl rounded-tl-sm px-3 md:px-3.5 py-2 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-on-surface-variant animate-bounce [animation-delay:0ms]" />
                <span className="w-2 h-2 rounded-full bg-on-surface-variant animate-bounce [animation-delay:150ms]" />
                <span className="w-2 h-2 rounded-full bg-on-surface-variant animate-bounce [animation-delay:300ms]" />
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

        {/* ========== INPUT AREA ========== */}
        <div className="p-3 md:p-6 pt-0 w-full max-w-2xl mx-auto flex-shrink-0" style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}>
          {(documents.length > 0 || uploadingDocument) && (
            <div className="flex flex-wrap items-center gap-1.5 mb-2 px-1" aria-label="Uploaded documents">
              {documents.map((doc) => (
                <div
                  key={doc._id}
                  className="inline-flex items-center gap-1.5 max-w-[230px] rounded-full border border-border bg-background/70 backdrop-blur-sm px-2.5 py-1 text-[11px] text-on-surface-variant"
                >
                  <span className="material-symbols-outlined text-[14px] text-foreground/70 flex-shrink-0">
                    {getDocumentIcon(doc.kind)}
                  </span>
                  <span
                    className="truncate"
                    title={`${doc.filename} · ${doc.chunkCount} indexed chunk${doc.chunkCount === 1 ? "" : "s"}`}
                  >
                    {doc.filename}
                  </span>
                  <span className="hidden sm:inline text-[10px] text-on-surface-variant/50 flex-shrink-0">
                    {doc.status === "processing"
                      ? "indexing..."
                      : `${doc.chunkCount} chunk${doc.chunkCount === 1 ? "" : "s"}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteDocument(doc._id)}
                    disabled={deletingDocumentId === doc._id || doc.status === "processing"}
                    aria-label={`Remove ${doc.filename}`}
                    title={doc.status === "processing" ? "Indexing in progress..." : "Remove document"}
                    className="p-0.5 -mr-0.5 rounded-full hover:bg-foreground/10 hover:text-foreground transition-colors disabled:opacity-40 flex-shrink-0"
                  >
                    <span className="material-symbols-outlined text-[14px]">
                      {deletingDocumentId === doc._id || doc.status === "processing" ? "hourglass_top" : "close"}
                    </span>
                  </button>
                </div>
              ))}
              {uploadingDocument && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background/70 px-2.5 py-1 text-[11px] text-on-surface-variant">
                  <span className="w-3 h-3 border-2 border-foreground/25 border-t-foreground rounded-full animate-spin" />
                  Indexing document...
                </span>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 mb-2 px-1">
            <label className="flex items-center gap-1.5 bg-background/60 backdrop-blur-sm border border-border rounded-full pl-2.5 pr-1 py-1.5 text-[11px] font-medium text-on-surface-variant hover:border-foreground/30 transition-colors">
              <span className="material-symbols-outlined text-[15px]">memory</span>
              <select
                value={selectedModel}
                onChange={(e) => handleModelChange(e.target.value)}
                disabled={loading}
                aria-label="AI model"
                className="bg-transparent border-none outline-none focus:ring-0 text-[11px] font-semibold text-foreground cursor-pointer max-w-[150px] disabled:opacity-50"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id} className="bg-background text-foreground">
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={openPersonaModal}
              disabled={loading}
              className="flex items-center gap-1.5 bg-background/60 backdrop-blur-sm border border-border rounded-full px-2.5 py-1.5 text-[11px] font-medium text-on-surface-variant hover:text-foreground hover:border-foreground/30 transition-colors disabled:opacity-50"
              title="Choose assistant persona"
            >
              <span className="material-symbols-outlined text-[15px]">{activePersona?.icon || "tune"}</span>
              {activePersona?.name || "Atlas"}
              <span className="material-symbols-outlined text-[14px] opacity-50">expand_more</span>
            </button>
            {selectedPersona === "custom" && customPrompt.trim() && (
              <span className="hidden sm:inline text-[10px] text-on-surface-variant/50 truncate max-w-[220px]" title={customPrompt}>
                {customPrompt}
              </span>
            )}
          </div>

          <div className="bg-background/50 backdrop-blur-[20px] border border-border shadow-[0_10px_40px_-10px_rgba(27,48,34,0.08)] rounded-[20px] p-1.5 flex items-end gap-1 focus-within:border-foreground/30 focus-within:ring-2 focus-within:ring-foreground/10 transition-all duration-300">
            <div className="flex items-center gap-0.5 mb-0.5 ml-1">
              <input
                ref={documentInputRef}
                type="file"
                accept={DOCUMENT_ACCEPT}
                onChange={handleDocumentFileChange}
                className="hidden"
                aria-hidden="true"
                tabIndex={-1}
              />
              <button
                type="button"
                onClick={() => documentInputRef.current?.click()}
                disabled={uploadingDocument || loading}
                aria-label="Upload document"
                title="Upload document (PDF, Markdown, TXT, code) — max 10 MB"
                className="p-2.5 md:p-2 text-on-surface-variant hover:text-foreground hover:bg-background/60 transition-all flex-shrink-0 rounded-full disabled:opacity-40"
              >
                <span className="material-symbols-outlined text-[20px] md:text-[22px]">
                  {uploadingDocument ? "hourglass_top" : "attach_file"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setShowImageModal(true)}
                aria-label="Generate image"
                className="p-2.5 md:p-2 text-on-surface-variant hover:text-foreground hover:bg-background/60 transition-all flex-shrink-0 rounded-full"
                title="Generate Image"
              >
                <span className="material-symbols-outlined text-[20px] md:text-[22px]">image</span>
              </button>
            </div>

            <textarea
              ref={composerRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={loading}
              aria-label="Message Atlas"
              className="w-full bg-transparent border-none focus:ring-0 resize-none max-h-32 py-2.5 px-2 font-body-md text-[13px] md:text-[14px] text-on-surface placeholder:text-on-surface-variant/60 outline-none disabled:opacity-50"
              placeholder={loading ? (isStreamingText ? "Atlas is responding..." : "Atlas is thinking...") : "Ask anything..."}
              rows={1}
              style={{ minHeight: "44px" }}
            />

            {loading ? (
              <button
                type="button"
                onClick={handleStopStreaming}
                title="Stop generating"
                aria-label="Stop generating"
                className="p-2.5 bg-foreground text-background rounded-[14px] hover:bg-foreground/90 transition-colors flex-shrink-0 shadow-sm flex items-center justify-center mb-0.5 mr-0.5"
              >
                <span className="material-symbols-outlined text-[20px] md:text-[22px]">stop</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSend}
                disabled={!input.trim()}
                title="Send message"
                aria-label="Send message"
                className="p-2.5 bg-foreground text-background rounded-[14px] hover:bg-foreground/90 transition-colors flex-shrink-0 shadow-sm flex items-center justify-center mb-0.5 mr-0.5 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span className="material-symbols-outlined text-[20px] md:text-[22px]">arrow_upward</span>
              </button>
            )}
          </div>
          <p className="text-center font-label-sm text-[10px] md:text-[11px] text-on-surface-variant mt-1.5 md:mt-2 opacity-70">
            Atlas uses {activeModelLabel} via {activeModelProvider}. Verify important information independently.
          </p>
        </div>
      </main>

      {/* ========== DELETE CONFIRMATION MODAL ========== */}
      {deleteConfirmId && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 backdrop-blur-sm"
          onClick={() => setDeleteConfirmId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-modal-title"
            className="bg-card rounded-2xl shadow-2xl border border-border p-6 w-[85vw] max-w-[320px] text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-12 h-12 mx-auto mb-4 rounded-full bg-red-50 flex items-center justify-center">
              <span className="material-symbols-outlined text-red-500 text-[28px]" style={{ fontVariationSettings: "'FILL' 1" }}>delete</span>
            </div>
            <h3 id="delete-modal-title" className="text-[15px] font-bold text-foreground mb-2">Delete conversation?</h3>
            <p className="text-[13px] text-on-surface-variant/70 mb-6 leading-relaxed">
              This will permanently delete this conversation and all its messages. This action cannot be undone.
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setDeleteConfirmId(null)}
                className="flex-1 py-2.5 px-4 rounded-xl border border-border text-[13px] font-medium text-on-surface-variant hover:bg-surface-container-high transition-all"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  await handleDeleteChat(deleteConfirmId);
                  setDeleteConfirmId(null);
                }}
                className="flex-1 py-2.5 px-4 rounded-xl bg-red-600 text-white text-[13px] font-medium hover:bg-red-700 transition-all"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========== IMAGE GENERATION MODAL ========== */}
      {showImageModal && (
        <div className="fixed inset-0 z-[80] flex items-end md:items-center justify-center">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => !imageGenerating && setShowImageModal(false)}
          />

          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="image-modal-title"
            className="relative w-full md:max-w-lg bg-card rounded-t-[28px] md:rounded-[28px] md:shadow-2xl p-6 md:p-8 animate-in slide-in-from-bottom md:slide-in-from-bottom-0 md:zoom-in-95 duration-300"
          >
            {/* Drag handle for mobile */}
            <div className="md:hidden absolute top-2 left-1/2 -translate-x-1/2 w-10 h-1 rounded-full bg-black/15" />

            <div className="flex items-center justify-between mb-6 mt-1 md:mt-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-foreground flex items-center justify-center">
                  <span className="material-symbols-outlined text-background text-[22px]">auto_awesome</span>
                </div>
                <div>
                  <h2 id="image-modal-title" className="font-headline-sm text-lg md:text-xl text-foreground font-bold">Image Synthesis</h2>
                  <p className="text-[10px] text-on-surface-variant uppercase tracking-widest font-black opacity-40">DALL-E 3 Powered</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowImageModal(false)}
                disabled={imageGenerating}
                aria-label="Close image dialog"
                className="p-2.5 md:p-2 text-on-surface-variant hover:text-foreground transition-colors disabled:opacity-30"
              >
                <span className="material-symbols-outlined text-[22px]">close</span>
              </button>
            </div>

            <div className="space-y-5">
              <div className="space-y-2">
                <label className="text-[11px] font-black text-foreground uppercase tracking-[0.1em] opacity-40 ml-1">Visual Description</label>
                <textarea
                  value={imagePrompt}
                  onChange={(e) => setImagePrompt(e.target.value)}
                  onKeyDown={handleImageKeyDown}
                  aria-label="Image description"
                  placeholder="A serene mountain landscape at sunset with vibrant colors..."
                  rows={3}
                  className="w-full bg-surface-container-low border border-outline-variant/40 rounded-[20px] px-5 py-4 text-sm outline-none focus:ring-4 focus:ring-foreground/10 focus:border-foreground/30 transition-all resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-[11px] font-black text-foreground uppercase tracking-[0.1em] opacity-40 ml-1">Resolution</label>
                  <div className="flex gap-2">
                    {[
                      { label: "Square", value: "1024x1024" as const },
                      { label: "Portrait", value: "1024x1792" as const },
                      { label: "Landscape", value: "1792x1024" as const },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setImageSize(opt.value)}
                        aria-pressed={imageSize === opt.value}
                        className={`flex-1 py-2 rounded-xl text-[10px] md:text-[11px] font-bold transition-all whitespace-nowrap ${
                          imageSize === opt.value
                            ? "bg-foreground text-background shadow-md"
                            : "bg-surface-container-low border border-outline-variant/30 text-on-surface-variant hover:bg-background"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[11px] font-black text-foreground uppercase tracking-[0.1em] opacity-40 ml-1">Quality</label>
                  <div className="flex gap-2">
                    {[
                      { label: "Standard", value: "standard" as const },
                      { label: "HD", value: "hd" as const },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setImageQuality(opt.value)}
                        aria-pressed={imageQuality === opt.value}
                        className={`flex-1 py-2 rounded-xl text-[11px] font-bold transition-all ${
                          imageQuality === opt.value
                            ? "bg-foreground text-background shadow-md"
                            : "bg-surface-container-low border border-outline-variant/30 text-on-surface-variant hover:bg-background"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowImageModal(false)}
                  disabled={imageGenerating}
                  className="flex-1 py-3.5 border border-outline-variant/40 rounded-[16px] text-[12px] font-bold text-on-surface-variant hover:bg-background transition-all disabled:opacity-30"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleGenerateImage}
                  disabled={!imagePrompt.trim() || imageGenerating}
                  className="flex-1 py-3.5 bg-foreground text-background rounded-[16px] text-[12px] font-bold hover:bg-foreground/90 transition-all shadow-md active:scale-[0.98] disabled:opacity-40 flex items-center justify-center gap-2"
                >
                  {imageGenerating ? (
                      <>
                        <span className="w-4 h-4 border-2 border-foreground/30 border-t-foreground rounded-full animate-spin" />
                        <span className="hidden md:inline">Generating...</span>
                      </>
                    ) : (
                      <>
                        <span className="material-symbols-outlined text-[18px]">auto_awesome</span>
                        <span className="hidden md:inline">Generate Image</span>
                        <span className="md:hidden">Generate</span>
                      </>
                    )}
                </button>
              </div>

              <p className="text-[10px] text-on-surface-variant/40 text-center leading-relaxed">
                Generates at 10 energy per image on the Free plan. Results are saved permanently to your gallery.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ========== PERSONA MODAL ========== */}
      {showPersonaModal && (
        <div
          className="fixed inset-0 z-[80] flex items-end md:items-center justify-center"
          onClick={() => !savingPersona && setShowPersonaModal(false)}
        >
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="persona-modal-title"
            className="relative w-full md:max-w-lg max-h-[85vh] overflow-y-auto bg-card rounded-t-[28px] md:rounded-[28px] md:shadow-2xl p-6 md:p-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-foreground flex items-center justify-center">
                  <span className="material-symbols-outlined text-background text-[22px]">tune</span>
                </div>
                <div>
                  <h2 id="persona-modal-title" className="font-headline-sm text-lg md:text-xl text-foreground font-bold">Assistant Persona</h2>
                  <p className="text-[10px] text-on-surface-variant uppercase tracking-widest font-black opacity-40">Per-chat instructions</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPersonaModal(false)}
                disabled={savingPersona}
                aria-label="Close persona dialog"
                className="p-2.5 md:p-2 text-on-surface-variant hover:text-foreground transition-colors disabled:opacity-30"
              >
                <span className="material-symbols-outlined text-[22px]">close</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
              {personas.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPersonaPick(p.id)}
                  aria-pressed={personaPick === p.id}
                  className={`flex items-start gap-3 rounded-2xl border p-3 text-left transition-all ${
                    personaPick === p.id
                      ? "border-foreground bg-foreground/5 shadow-sm"
                      : "border-border bg-surface-container-low/40 hover:bg-surface-container-high/40"
                  }`}
                >
                  <span className={`material-symbols-outlined text-[20px] mt-0.5 ${personaPick === p.id ? "text-foreground" : "text-on-surface-variant"}`}>{p.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-foreground">{p.name}</span>
                      {personaPick === p.id && (
                        <span className="material-symbols-outlined text-[16px] text-foreground" style={{ fontVariationSettings: "'FILL' 1" }}>check_circle</span>
                      )}
                    </span>
                    <span className="block text-[11px] text-on-surface-variant/70 leading-snug mt-0.5">{p.description}</span>
                  </span>
                </button>
              ))}
            </div>

            {personaPick === "custom" && (
              <div className="mb-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-black text-foreground uppercase tracking-[0.1em] opacity-40 ml-1">Custom Instructions</label>
                  <span className="text-[10px] text-on-surface-variant/50">{personaDraft.length}/2000</span>
                </div>
                <textarea
                  value={personaDraft}
                  onChange={(e) => setPersonaDraft(e.target.value)}
                  maxLength={2000}
                  aria-label="Custom instructions"
                  rows={4}
                  placeholder="e.g. You are a concise product strategist. Always answer with bullet points and a clear recommendation."
                  className="w-full bg-surface-container-low border border-outline-variant/40 rounded-[20px] px-5 py-4 text-sm outline-none focus:ring-4 focus:ring-foreground/10 focus:border-foreground/30 transition-all resize-none"
                />
              </div>
            )}

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={() => setShowPersonaModal(false)}
                disabled={savingPersona}
                className="flex-1 py-3.5 border border-outline-variant/40 rounded-[16px] text-[12px] font-bold text-on-surface-variant hover:bg-background transition-all disabled:opacity-30"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSavePersona}
                disabled={savingPersona || (personaPick === "custom" && !personaDraft.trim())}
                className="flex-1 py-3.5 bg-foreground text-background rounded-[16px] text-[12px] font-bold hover:bg-foreground/90 transition-all shadow-md active:scale-[0.98] disabled:opacity-40 flex items-center justify-center gap-2"
              >
                {savingPersona ? "Saving..." : "Save Persona"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
