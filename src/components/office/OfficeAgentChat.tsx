'use client';

/**
 * Chat 1:1 con un agente del Agent Office (S01).
 *
 * Cambios frente a la versión anterior:
 *   - Deja de mandar todo al hilo del fundador con el prefijo "[Directed to …]".
 *   - Cada agente tiene SU chat en Convex (`kind='agent'`, ligado a sessionId + agentKey).
 *   - El historial se lee del servidor (sobrevive a recargas y a cambiar de agente).
 *   - El system prompt lo elige el servidor: persona del agente, no el arquitecto de Avril.
 *
 * La UI no inventa historial: muestra lo persistido y, mientras se espera la
 * respuesta, solo el mensaje optimista propio.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { cn } from '@/lib/utils';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';
import remarkBreaks from 'remark-breaks';

type AgentOption = {
  agentKey: string;
  name: string;
  role?: string;
  status: string;
};

type TurnMetaLite = {
  confidence: 'high' | 'medium' | 'low';
  sources: string[];
  tools: Array<{ tool: string; ok: boolean; error?: string }>;
  unknowns: string[];
  generatedAt: string;
};

type ServerMessage = {
  _id: string;
  authorType: 'human' | 'agent' | string;
  authorId: string;
  content: string;
  meta?: TurnMetaLite | null;
  createdAt: string;
};

type PendingMessage = { content: string; at: number };

type ToolProposal = {
  id: string;
  tool: string;
  arguments: Record<string, unknown>;
  summary: string;
  expiresAt?: number;
};

type ServerProposal = {
  _id: string;
  tool: string;
  args: unknown;
  summary: string;
  status: string;
  createdAt: string;
  expiresAt: number;
};

type ServerToolCall = {
  _id: string;
  tool: string;
  ok: boolean;
  error: string | null;
  runId: string | null;
  activityId: string | null;
  createdAt: string;
};

type ModelChoice = 'auto' | 'openai' | 'venice' | 'codex' | 'opus' | 'mock';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';
const POLL_MS = 4000;
const MODEL_STORAGE_KEY = 'avril-dashboard:agent-model';

export default function OfficeAgentChat({
  agents,
  sessionId,
  selectedAgentKey,
  onSelectAgent,
  draft,
}: {
  agents: AgentOption[];
  sessionId: string;
  selectedAgentKey: string | null;
  onSelectAgent: (key: string) => void;
  /** Texto inicial sugerido (p. ej., tras definir la intención). */
  draft?: string | null;
}) {
  const [messages, setMessages] = useState<ServerMessage[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // El borrador se toma como valor inicial (el chat se monta al entrar a la
  // pestaña) y también se sincroniza si llega después.
  const [input, setInput] = useState(() => {
    if (draft) return draft.trim();
    if (typeof window !== 'undefined') {
      const stored = window.sessionStorage.getItem('avril:office:chat-draft');
      if (stored) return stored;
    }
    return '';
  });

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem('avril:office:chat-draft');
    }
  }, []);

  useEffect(() => {
    if (draft) setInput(draft);
  }, [draft]);
  const [sending, setSending] = useState(false);
  const [model, setModel] = useState<ModelChoice>('auto');
  const [pending, setPending] = useState<PendingMessage | null>(null);
  /** Propuesta de acción real pendiente de confirmación (S02b). */
  const [proposal, setProposal] = useState<ToolProposal | null>(null);
  /** Tool de lectura usada en el último turno (señal visual; no se persiste en S02a). */
  const [toolNote, setToolNote] = useState<string | null>(null);
  /** Traza persistida de tools del orquestador (S03). */
  const [toolCalls, setToolCalls] = useState<ServerToolCall[]>([]);
  const [selectorOpen, setSelectorOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** Solo auto-scroll si el usuario está cerca del final; si sube a leer, no lo bajamos. */
  const isAtBottomRef = useRef(true);

  const activeAgent = agents.find((a) => a.agentKey === selectedAgentKey) ?? agents[0] ?? null;
  const activeAgentKey = activeAgent?.agentKey ?? null;
  /** Evita que una respuesta lenta de otro agente pise el hilo activo. */
  const activeAgentKeyRef = useRef<string | null>(activeAgentKey);

  const authHeaders = useMemo<Record<string, string>>(() => {
    const headers: Record<string, string> = {};
    if (DASHBOARD_TOKEN) headers['x-dashboard-token'] = DASHBOARD_TOKEN;
    return headers;
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(MODEL_STORAGE_KEY);
      if (
        saved === 'auto' ||
        saved === 'openai' ||
        saved === 'venice' ||
        saved === 'codex' ||
        saved === 'opus' ||
        saved === 'mock'
      ) {
        setModel(saved);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(MODEL_STORAGE_KEY, model);
    } catch {
      // ignore
    }
  }, [model]);

  const load = useCallback(async () => {
    if (!sessionId || !activeAgentKey) {
      setMessages([]);
      setChatId(null);
      return;
    }
    const requestedAgentKey = activeAgentKey;
    const query = new URLSearchParams({ sessionId, agentKey: activeAgentKey });
    try {
      const res = await fetch(`/api/orchestration/agent-chat?${query.toString()}`, {
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders,
      });
      const data = await res.json().catch(() => ({}));
      if (activeAgentKeyRef.current !== requestedAgentKey) return;
      if (!res.ok || data?.ok === false) {
        if (res.status === 404) {
          // El agente aún no está registrado en la sesión: sin historial, sin error ruidoso.
          setMessages([]);
          setChatId(null);
          setError(null);
          return;
        }
        setError(data?.error?.message ?? `No se pudo cargar la conversación (HTTP ${res.status}).`);
        return;
      }
      setError(null);
      setChatId(typeof data.chatId === 'string' ? data.chatId : null);
      setMessages(Array.isArray(data.messages) ? (data.messages as ServerMessage[]) : []);
      setToolCalls(Array.isArray(data.toolCalls) ? (data.toolCalls as ServerToolCall[]) : []);
      const pending = Array.isArray(data.proposals) ? (data.proposals as ServerProposal[]) : [];
      setProposal((current) =>
        current ??
        (pending[0]
          ? {
              id: pending[0]._id,
              tool: pending[0].tool,
              arguments: (pending[0].args ?? {}) as Record<string, unknown>,
              summary: pending[0].summary,
              expiresAt: pending[0].expiresAt,
            }
          : null)
      );
    } catch (err) {
      if (activeAgentKeyRef.current !== requestedAgentKey) return;
      setError(err instanceof Error ? err.message : 'No se pudo cargar la conversación.');
    }
  }, [sessionId, activeAgentKey, authHeaders]);

  // Cambio de agente = otro hilo: se limpia el estado local y se relee del servidor.
  useEffect(() => {
    activeAgentKeyRef.current = activeAgentKey;
    setMessages([]);
    setChatId(null);
    setError(null);
    setPending(null);
    setToolNote(null);
    setToolCalls([]);
    setProposal(null);
    if (!activeAgentKey) return;

    setLoading(true);
    void load().finally(() => setLoading(false));
    const id = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(id);
  }, [activeAgentKey, load]);

  // El mensaje optimista desaparece cuando el servidor ya lo persistió (mismo texto, reciente).
  useEffect(() => {
    if (!pending) return;
    const persisted = messages.some((m) => {
      if (m.authorType !== 'human') return false;
      if (m.content.trim() !== pending.content) return false;
      const at = Date.parse(m.createdAt);
      return !Number.isFinite(at) || at >= pending.at - 5000;
    });
    if (persisted) setPending(null);
  }, [messages, pending]);

  useEffect(() => {
    if (!isAtBottomRef.current) return;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, pending, sending]);

  useEffect(() => {
    isAtBottomRef.current = true;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
    inputRef.current?.focus();
  }, [activeAgentKey]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isAtBottomRef.current = distanceFromBottom < 80;
  };

  const sendMessage = useCallback(async () => {
    const text = input.trim();
    if (!text || !activeAgent || !sessionId || sending) return;

    const startedAt = Date.now();
    setInput('');
    setSending(true);
    setError(null);
    setToolNote(null);
    setProposal(null);
    setPending({ content: text, at: startedAt });

    try {
      const res = await fetch('/api/chat/respond', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          sessionId,
          agentKey: activeAgent.agentKey,
          message: text,
          model,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok === false) {
        setError(data?.error?.message ?? `No se pudo contactar a ${activeAgent.name} (HTTP ${res.status}).`);
        setPending(null);
        return;
      }
      if (typeof data.chatId === 'string') setChatId(data.chatId);

      const rawProposal = data?.proposal;
      if (
        data?.requiresConfirmation === true &&
        rawProposal &&
        typeof rawProposal.id === 'string' &&
        typeof rawProposal.tool === 'string'
      ) {
        setProposal({
          id: rawProposal.id,
          tool: rawProposal.tool,
          arguments: (rawProposal.arguments ?? {}) as Record<string, unknown>,
          summary: typeof rawProposal.summary === 'string' ? rawProposal.summary : '',
          ...(typeof rawProposal.expiresAt === 'number' ? { expiresAt: rawProposal.expiresAt } : {}),
        });
      } else {
        setProposal(null);
      }

      const calls = Array.isArray(data?.toolCalls)
        ? (data.toolCalls as Array<{ tool?: string; ok?: boolean }>)
        : [];
      if (calls.length) {
        setToolNote(
          `Herramienta${calls.length > 1 ? 's' : ''}: ${calls
            .map((call) => `${call.tool ?? '?'}${call.ok === false ? ' (error)' : ''}`)
            .join(', ')}`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
      setPending(null);
    } finally {
      setSending(false);
      void load();
      inputRef.current?.focus();
    }
  }, [input, activeAgent, sessionId, sending, authHeaders, load, model]);

  const confirmProposal = useCallback(async () => {
    if (!proposal || !activeAgent || !sessionId || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/chat/respond', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          sessionId,
          agentKey: activeAgent.agentKey,
          confirmProposalId: proposal.id,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok === false) {
        setError(data?.error?.message ?? `No se pudo ejecutar la acción (HTTP ${res.status}).`);
        if (res.status === 404 || res.status === 409) {
          setProposal(null);
          void load();
        }
        return;
      }
      setProposal(null);
      setToolNote(`Acción ejecutada: ${proposal.tool}`);
      if (typeof data?.warning === 'string' && data.warning) setError(data.warning);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo ejecutar la acción.');
    } finally {
      setSending(false);
      void load();
      inputRef.current?.focus();
    }
  }, [proposal, activeAgent, sessionId, sending, authHeaders, load]);

  const cancelProposal = useCallback(async () => {
    if (!proposal || !activeAgent || !sessionId) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/chat/respond', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          sessionId,
          agentKey: activeAgent.agentKey,
          cancelProposalId: proposal.id,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok === false) {
        setError(data?.error?.message ?? `No se pudo cancelar la propuesta (HTTP ${res.status}).`);
        return;
      }
      setProposal(null);
      setToolNote(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cancelar la propuesta.');
    } finally {
      setSending(false);
      void load();
    }
  }, [proposal, activeAgent, sessionId, sending, authHeaders, load]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  const visibleMessages = useMemo(() => {
    if (!pending) return messages;
    const alreadyThere = messages.some(
      (m) => m.authorType === 'human' && m.content.trim() === pending.content && Date.parse(m.createdAt) >= pending.at - 5000,
    );
    if (alreadyThere) return messages;
    return [
      ...messages,
      {
        _id: 'pending-user',
        authorType: 'human',
        authorId: 'user',
        content: pending.content,
        createdAt: new Date(pending.at).toISOString(),
      } satisfies ServerMessage,
    ];
  }, [messages, pending]);

  if (!activeAgent) {
    return (
      <GlassPanel className="flex h-[280px] items-center justify-center p-4 xl:h-[320px]">
        <p className="text-xs text-muted-foreground">No agents available to chat with.</p>
      </GlassPanel>
    );
  }

  return (
    <GlassPanel className="flex h-[320px] flex-col overflow-hidden xl:h-[360px]">
      {/* Agent selector bar */}
      <div className="flex items-center gap-2 border-b border-border/60 px-4 py-3">
        <div className="relative flex-1">
          <button
            type="button"
            onClick={() => setSelectorOpen((v) => !v)}
            className="flex w-full items-center gap-2 rounded-lg border border-border/60 bg-background/40 px-3 py-1.5 text-left transition-colors hover:border-brand/30 hover:bg-surface/60"
          >
            <span className="inline-block h-2 w-2 flex-shrink-0 rounded-full bg-emerald-400" />
            <span className="truncate font-heading text-sm font-medium text-foreground">{activeAgent.name}</span>
            <span className="truncate text-[11px] text-muted-foreground">{activeAgent.role}</span>
            <svg
              className={`ml-auto h-3.5 w-3.5 text-slate-400 transition-transform ${selectorOpen ? 'rotate-180' : ''}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>

          {selectorOpen && (
            <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-[200px] overflow-y-auto rounded-lg border border-border/70 bg-background/95 shadow-2xl backdrop-blur-xl">
              {agents.map((ag) => (
                <button
                  key={ag.agentKey}
                  type="button"
                  onClick={() => {
                    onSelectAgent(ag.agentKey);
                    setSelectorOpen(false);
                  }}
                  className={cn(
                    'flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-surface/60',
                    ag.agentKey === activeAgent.agentKey && 'bg-brand/10'
                  )}
                >
                  <span className="inline-block h-2 w-2 flex-shrink-0 rounded-full bg-emerald-400" />
                  <span className="truncate text-sm text-foreground">{ag.name}</span>
                  <span className="ml-auto truncate text-[10px] text-muted-foreground">{ag.role}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <span className="flex-shrink-0 text-[10px] text-muted-foreground">
          {visibleMessages.length} msg{visibleMessages.length !== 1 ? 's' : ''}
          {chatId ? '' : ' · sin hilo'}
        </span>

        <select
          value={model}
          onChange={(e) => setModel(e.target.value as ModelChoice)}
          title="Auto usa el proveedor genérico OpenAI-compatible si está configurado"
          className="flex-shrink-0 rounded-md border border-border/60 bg-background/40 px-1.5 py-1 text-[11px] text-foreground"
        >
          <option value="auto">Auto</option>
          <option value="openai">OpenAI-compatible</option>
          <option value="venice">Venice</option>
          <option value="codex">Codex (bridge)</option>
          <option value="opus">Opus (bridge)</option>
          {process.env.NODE_ENV !== 'production' && <option value="mock">Mock (solo dev)</option>}
        </select>
      </div>

      {error && (
        <p className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-1.5 text-[11px] text-rose-300">{error}</p>
      )}
      {toolNote && (
        <p className="border-b border-border/40 bg-background/20 px-4 py-1 text-[10px] text-muted-foreground">
          🔧 {toolNote}
        </p>
      )}
      {toolCalls.length > 0 && (
        <details className="border-b border-border/40 bg-background/20 px-4 py-1.5">
          <summary className="cursor-pointer select-none text-[10px] text-muted-foreground">
            Traza del orquestador · {toolCalls.length}
          </summary>
          <ul className="mt-1 space-y-0.5">
            {toolCalls.slice(0, 10).map((call) => (
              <li key={call._id} className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                <span className="font-mono text-foreground/80">{call.tool}</span>
                <span className={call.ok ? 'text-emerald-300' : 'text-rose-300'}>{call.ok ? 'ok' : 'error'}</span>
                <span>{new Date(call.createdAt).toLocaleTimeString()}</span>
                {call.runId && (
                  <a
                    href={`/agents/swarmy?runId=${encodeURIComponent(call.runId)}`}
                    className="text-brand hover:underline"
                  >
                    Ver run
                  </a>
                )}
                {call.error && <span className="text-rose-300/80">{call.error.slice(0, 100)}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Messages */}
      <div ref={scrollRef} onScroll={handleScroll} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {visibleMessages.length === 0 && (
          <div className="flex h-full items-center justify-center">
            <div className="space-y-1 text-center">
              <p className="text-xs text-muted-foreground">
                {loading ? 'Cargando conversación…' : `Send a message to ${activeAgent.name}`}
              </p>
              <p className="text-[10px] text-muted-foreground/70">
                Hilo independiente por agente, persistido en Convex. La ejecución real se asigna en Runs.
              </p>
            </div>
          </div>
        )}
        {visibleMessages.map((msg) => {
          const isHuman = msg.authorType === 'human';
          const authorName =
            !isHuman && msg.authorId === activeAgent.agentKey ? activeAgent.name : msg.authorId || activeAgent.name;
          return (
            <div key={msg._id} className={`flex ${isHuman ? 'justify-end' : 'justify-start'}`}>
              <div
                className={cn(
                  'max-w-[85%] rounded-xl px-3 py-2 text-sm leading-relaxed',
                  isHuman
                    ? 'border border-brand/30 bg-brand/15 text-foreground'
                    : 'border border-border/60 bg-background/40 text-foreground/90'
                )}
              >
                {!isHuman && <p className="mb-1 text-[10px] font-medium text-muted-foreground">{authorName}</p>}
                <div className="chat-markdown break-words">
                  <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} rehypePlugins={[rehypeSanitize]}>
                    {msg.content}
                  </ReactMarkdown>
                </div>
                {!isHuman && msg.meta && (
                  <details className="mt-1 border-t border-border/40 pt-1 text-[10px] text-muted-foreground">
                    <summary className="cursor-pointer select-none">
                      Cómo lo sé · {msg.meta.confidence}
                    </summary>
                    <ul className="mt-1 space-y-0.5">
                      {msg.meta.sources.length > 0 && <li>Fuentes: {msg.meta.sources.join(' · ')}</li>}
                      {msg.meta.tools.length > 0 && (
                        <li>
                          Herramientas:{' '}
                          {msg.meta.tools.map((tool) => `${tool.tool}${tool.ok ? '' : ' (error)'}`).join(', ')}
                        </li>
                      )}
                      {msg.meta.unknowns.map((unknown) => (
                        <li key={unknown}>Límite: {unknown}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </div>
          );
        })}
        {sending && (
          <div className="flex justify-start">
            <div className="rounded-xl border border-border/60 bg-background/40 px-3 py-2">
              <p className="mb-1 text-[10px] font-medium text-muted-foreground">{activeAgent.name}</p>
              <div className="flex gap-1">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400" />
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400 [animation-delay:150ms]" />
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400 [animation-delay:300ms]" />
              </div>
            </div>
          </div>
        )}
      </div>

      {proposal && (
        <div className="space-y-1.5 border-t border-amber-500/30 bg-amber-500/10 px-4 py-2">
          <p className="font-heading text-[10px] uppercase tracking-wide text-amber-200">
            Acción pendiente de confirmación
          </p>
          <p className="whitespace-pre-wrap text-[11px] text-amber-100/90">{proposal.summary || proposal.tool}</p>
          {proposal.expiresAt ? (
            <p className="text-[10px] text-amber-200/70">
              Propuesta {proposal.id} · válida hasta {new Date(proposal.expiresAt).toLocaleTimeString()}
            </p>
          ) : (
            <p className="text-[10px] text-amber-200/70">Propuesta {proposal.id}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void confirmProposal()}
              disabled={sending}
              className="rounded-full border border-amber-400/50 bg-amber-400/20 px-3 py-1 font-heading text-[11px] text-amber-100 transition-colors hover:bg-amber-400/30 disabled:opacity-50"
            >
              Confirmar
            </button>
            <button
              type="button"
              onClick={() => void cancelProposal()}
              disabled={sending}
              className="rounded-full border border-border/60 bg-background/40 px-3 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Input */}
      <div className="border-t border-border/60 px-4 py-3">
        <div className="flex gap-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={`Message ${activeAgent.name}...`}
            rows={1}
            disabled={sending}
            className="flex-1 resize-none rounded-lg border border-border/60 bg-background/40 px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:ring-1 focus:ring-brand/50 disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => void sendMessage()}
            disabled={sending || !input.trim()}
            className="flex-shrink-0 rounded-lg border border-brand/40 bg-brand/20 px-3 py-2 text-sm font-heading font-medium text-brand transition-colors hover:bg-brand/30 disabled:cursor-not-allowed disabled:opacity-30"
          >
            Send
          </button>
        </div>
      </div>
    </GlassPanel>
  );
}
