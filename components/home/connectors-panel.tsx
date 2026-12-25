'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  BookOpen,
  Box,
  Bug,
  CalendarClock,
  CalendarDays,
  Check,
  Cloud,
  ConciergeBell,
  CreditCard,
  Database,
  ExternalLink,
  Facebook,
  Figma,
  FileSpreadsheet,
  FileText,
  Github,
  Gitlab,
  Globe,
  Hash,
  HardDrive,
  Instagram,
  LifeBuoy,
  Linkedin,
  ListChecks,
  ListTodo,
  Loader2,
  Mail,
  Megaphone,
  MessagesSquare,
  MoreHorizontal,
  NotebookPen,
  Plug,
  Plus,
  Power,
  Presentation,
  RefreshCw,
  Search,
  ShoppingBag,
  Table,
  Trello,
  Twitch,
  Twitter,
  Unplug,
  Video,
  Wrench,
  X,
  Youtube,
  type LucideIcon,
} from 'lucide-react';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';
/** Google Workspace directo es WIP; la ruta visible para clientes es DigitalOcean. */
const SHOW_GOOGLE_WORKSPACE = process.env.NEXT_PUBLIC_SHOW_GOOGLE_WORKSPACE_MCP === 'true';

function authHeaders(): Record<string, string> {
  return DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {};
}

type Notice = { kind: 'ok' | 'error' | 'info'; text: string } | null;

type GoogleStatus = {
  connected: boolean;
  status: string;
  configured: boolean;
  missing: string[];
  accountLabel: string | null;
  lastError: string | null;
};

type DoConnection = { id: string; provider: string; status: string };

type DoStatus = {
  active: boolean;
  actorId?: string;
  endpointUrl?: string;
  connections: DoConnection[];
};

type Provider = {
  name: string;
  displayName: string;
  authTypes: string[];
  connectable: boolean;
  reason: string;
  oauthSetupUrl?: string;
};

type McpConnector = {
  extensionId: string;
  key: string;
  name: string;
  endpointUrl: string | null;
  transport: string;
  authMode: string;
  enabled: boolean;
  canToggle: boolean;
  toolCount: number;
  writeToolCount: number;
};

type PendingConnection = {
  provider: string;
  displayName: string;
  connectUrl: string | null;
  verificationCode: string | null;
};

type CatalogFilter = 'all' | 'connected' | 'oauth' | 'keyless' | 'unavailable';

const FILTERS: Array<{ id: CatalogFilter; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'connected', label: 'Conectados' },
  { id: 'oauth', label: 'OAuth' },
  { id: 'keyless', label: 'Sin login' },
  { id: 'unavailable', label: 'No disponibles' },
];

const REASON_LABEL: Record<string, string> = {
  requires_team_oauth_client: 'Requiere una OAuth app del equipo en DigitalOcean.',
  requires_user_token: 'Requiere API key; todavía no está habilitado.',
  unavailable: 'No disponible por ahora.',
};

const CONNECTION_TONE: Record<string, 'connected' | 'pending' | 'error' | 'neutral'> = {
  active: 'connected',
  pending: 'pending',
  expired: 'error',
  error: 'error',
};

const CONNECTION_LABEL: Record<string, string> = {
  active: 'Conectado',
  pending: 'Pendiente',
  expired: 'Expirado',
  error: 'Error',
};

/** Icono por app cuando el catálogo la reconoce; si no, se usa la inicial. */
const CONNECTOR_ICONS: Record<string, LucideIcon> = {
  gmail: Mail,
  google: Globe,
  googledrive: HardDrive,
  googlecalendar: CalendarDays,
  googledocs: FileText,
  googlesheets: FileSpreadsheet,
  googleslides: Presentation,
  notion: NotebookPen,
  slack: Hash,
  github: Github,
  gitlab: Gitlab,
  figma: Figma,
  stripe: CreditCard,
  supabase: Database,
  hubspot: Megaphone,
  exa: Search,
  youcom: Search,
  shopify: ShoppingBag,
  airtable: Table,
  asana: ListChecks,
  trello: Trello,
  linear: ListTodo,
  jira: Bug,
  confluence: BookOpen,
  discord: MessagesSquare,
  linkedin: Linkedin,
  twitter: Twitter,
  facebook: Facebook,
  instagram: Instagram,
  youtube: Youtube,
  twitch: Twitch,
  dropbox: Box,
  zoom: Video,
  calendly: CalendarClock,
  intercom: ConciergeBell,
  zendesk: LifeBuoy,
  salesforce: Cloud,
  digitalocean: Cloud,
  venice: Wrench,
};

const CONNECTOR_ICON_ENTRIES = Object.entries(CONNECTOR_ICONS).sort(
  ([a], [b]) => b.length - a.length,
);

function normalizeIconKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function resolveConnectorIcon(...values: Array<string | null | undefined>): LucideIcon | undefined {
  for (const value of values) {
    if (!value) continue;
    const key = normalizeIconKey(value);
    if (!key) continue;
    const exact = CONNECTOR_ICONS[key];
    if (exact) return exact;
    for (const [candidate, icon] of CONNECTOR_ICON_ENTRIES) {
      if (candidate.length >= 5 && key.startsWith(candidate)) return icon;
    }
  }
  return undefined;
}

function initials(value: string): string {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '•';
  if (parts.length === 1) return parts[0]![0]!.toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function providerAuthLabel(provider: Provider): string {
  const types = provider.authTypes.map((type) => type.toLowerCase());
  if (types.includes('none')) return 'Sin login';
  if (types.includes('shared_api_key')) return 'API key compartida';
  if (types.includes('oauth')) return 'OAuth';
  if (types.includes('user_oauth_app')) return 'OAuth del equipo';
  if (types.includes('user_token')) return 'API key';
  return 'Conector';
}

function providerDescription(provider: Provider): string {
  const types = provider.authTypes.map((type) => type.toLowerCase());
  const connected = types.includes('none') || types.includes('shared_api_key');
  if (!provider.connectable) return REASON_LABEL[provider.reason] ?? 'No disponible por ahora.';
  return connected
    ? 'Conecta sin iniciar sesión y usa sus herramientas de solo lectura.'
    : 'Conecta tu cuenta y usa sus herramientas de solo lectura.';
}

function hostLabel(endpointUrl: string | null): string {
  if (!endpointUrl) return 'servidor stdio';
  try {
    return new URL(endpointUrl).host;
  } catch {
    return endpointUrl;
  }
}

function StatusPill({
  tone = 'neutral',
  children,
}: {
  tone?: 'connected' | 'pending' | 'error' | 'neutral' | 'brand';
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium leading-none',
        tone === 'connected' && 'border-mint-line bg-mint-soft text-mint-text',
        tone === 'pending' && 'border-step-line bg-step-soft text-step-text',
        tone === 'error' && 'border-danger/40 bg-danger/10 text-danger',
        tone === 'brand' && 'border-brand/30 bg-brand/10 text-brand',
        tone === 'neutral' && 'border-border/70 bg-surface/60 text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

function ConnectorMark({
  icon: Icon,
  label,
  active,
}: {
  icon?: LucideIcon;
  label?: string;
  active?: boolean;
}) {
  return (
    <span
      className={cn(
        'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border font-heading text-xs font-semibold',
        active
          ? 'border-brand/40 bg-brand/15 text-brand'
          : 'border-border/70 bg-black/30 text-muted-foreground',
      )}
    >
      {Icon ? <Icon size={16} /> : (label ?? '•')}
    </span>
  );
}

function RowMenu({
  items,
  label,
}: {
  items: Array<{ label: string; onSelect: () => void; danger?: boolean; disabled?: boolean }>;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    function onPointerDown(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!items.length) return null;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border/60 text-muted-foreground transition-colors hover:bg-surface-raised hover:text-foreground"
      >
        <MoreHorizontal size={15} />
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-30 mt-1 w-52 rounded-xl border border-border/70 bg-surface-overlay p-1 shadow-2xl"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={cn(
                'block w-full rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors disabled:opacity-40',
                item.danger
                  ? 'text-danger hover:bg-danger/10'
                  : 'text-foreground hover:bg-surface-raised',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function ConnectorsPanel({ canManage }: { canManage: boolean }) {
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  const [googleLoading, setGoogleLoading] = useState(true);

  const [doStatus, setDoStatus] = useState<DoStatus | null>(null);
  const [doLoading, setDoLoading] = useState(true);
  const [doError, setDoError] = useState('');

  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [providersLoading, setProvidersLoading] = useState(false);
  const [providersError, setProvidersError] = useState('');

  const [connectors, setConnectors] = useState<McpConnector[]>([]);
  const [connectorsLoading, setConnectorsLoading] = useState(true);
  const [connectorsError, setConnectorsError] = useState('');

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<CatalogFilter>('all');
  const [visibleCount, setVisibleCount] = useState(12);
  const [pendingConnection, setPendingConnection] = useState<PendingConnection | null>(null);

  const [customOpen, setCustomOpen] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customKey, setCustomKey] = useState('');
  const [customEndpoint, setCustomEndpoint] = useState('');
  const [customError, setCustomError] = useState('');
  const [customBusy, setCustomBusy] = useState(false);

  const loadGoogle = useCallback(async () => {
    try {
      const response = await fetch('/api/oauth/google/status', {
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        setGoogle(null);
        return;
      }
      setGoogle({
        connected: body.connected === true,
        status: String(body.status ?? 'disconnected'),
        configured: body.configured !== false,
        missing: Array.isArray(body.missing) ? body.missing : [],
        accountLabel: body.accountLabel ?? null,
        lastError: body.lastError ?? null,
      });
    } catch {
      setGoogle(null);
    } finally {
      setGoogleLoading(false);
    }
  }, []);

  const loadDo = useCallback(async (): Promise<DoStatus | null> => {
    try {
      const response = await fetch('/api/integrations/digitalocean/status', {
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        setDoStatus(null);
        setDoError(
          response.status === 403
            ? 'Tu rol no permite administrar el gateway de DigitalOcean.'
            : 'No se pudo consultar el gateway de DigitalOcean.',
        );
        return null;
      }
      const next: DoStatus = {
        active: body.active === true,
        actorId: body.actorId ?? undefined,
        endpointUrl: body.endpointUrl ?? undefined,
        connections: Array.isArray(body.connections) ? (body.connections as DoConnection[]) : [],
      };
      setDoStatus(next);
      setDoError('');
      return next;
    } catch {
      setDoStatus(null);
      setDoError('No se pudo consultar el gateway de DigitalOcean.');
      return null;
    } finally {
      setDoLoading(false);
    }
  }, []);

  const loadProviders = useCallback(async () => {
    setProvidersLoading(true);
    setProvidersError('');
    try {
      const response = await fetch('/api/integrations/digitalocean/providers', {
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        setProviders([]);
        setProvidersError(
          response.status === 403
            ? 'Tu rol no permite ver el catálogo de apps.'
            : 'No se pudo cargar el catálogo de apps.',
        );
        return;
      }
      setProviders(Array.isArray(body.providers) ? (body.providers as Provider[]) : []);
    } catch {
      setProviders([]);
      setProvidersError('No se pudo cargar el catálogo de apps.');
    } finally {
      setProvidersLoading(false);
    }
  }, []);

  const loadConnectors = useCallback(async () => {
    try {
      const response = await fetch('/api/orchestration/extensions/connectors', {
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        setConnectorsError(
          response.status === 403
            ? 'Tu rol no permite ver los conectores personalizados.'
            : 'No se pudieron leer los conectores personalizados.',
        );
        return;
      }
      setConnectors(Array.isArray(body.connectors) ? (body.connectors as McpConnector[]) : []);
      setConnectorsError('');
    } catch {
      setConnectorsError('No se pudieron leer los conectores personalizados.');
    } finally {
      setConnectorsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (SHOW_GOOGLE_WORKSPACE) void loadGoogle();
    void loadDo();
    void loadConnectors();
  }, [loadGoogle, loadDo, loadConnectors]);

  useEffect(() => {
    if (!doStatus?.active || providers !== null || providersLoading) return;
    void loadProviders();
  }, [doStatus?.active, providers, providersLoading, loadProviders]);

  useEffect(() => {
    function onFocus() {
      if (SHOW_GOOGLE_WORKSPACE) void loadGoogle();
      void loadDo();
      void loadConnectors();
    }
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadGoogle, loadDo, loadConnectors]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), notice.kind === 'error' ? 8000 : 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!customOpen) return undefined;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !customBusy) setCustomOpen(false);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [customOpen, customBusy]);

  const connectionByProvider = useMemo(() => {
    const map = new Map<string, DoConnection>();
    for (const connection of doStatus?.connections ?? []) {
      map.set(connection.provider, connection);
    }
    return map;
  }, [doStatus?.connections]);

  const providerBySlug = useMemo(() => {
    const map = new Map<string, Provider>();
    for (const provider of providers ?? []) map.set(provider.name, provider);
    return map;
  }, [providers]);

  const providerName = useCallback(
    (slug: string) => providerBySlug.get(slug)?.displayName ?? slug,
    [providerBySlug],
  );

  const connectableCount = useMemo(
    () => (providers ?? []).filter((provider) => provider.connectable).length,
    [providers],
  );

  const filteredProviders = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = (providers ?? []).filter((provider) => {
      const connected = connectionByProvider.has(provider.name);
      const matches =
        !q ||
        provider.name.toLowerCase().includes(q) ||
        provider.displayName.toLowerCase().includes(q);
      if (!matches) return false;

      const types = provider.authTypes.map((type) => type.toLowerCase());
      if (filter === 'connected') return connected;
      if (filter === 'oauth') return types.includes('oauth') || types.includes('user_oauth_app');
      if (filter === 'keyless') return types.includes('none') || types.includes('shared_api_key');
      if (filter === 'unavailable') return !provider.connectable && !connected;
      return q ? true : provider.connectable || connected;
    });

    return rows.sort(
      (a, b) =>
        Number(connectionByProvider.has(b.name)) - Number(connectionByProvider.has(a.name)) ||
        a.displayName.localeCompare(b.displayName),
    );
  }, [providers, query, filter, connectionByProvider]);

  useEffect(() => {
    setVisibleCount(12);
  }, [query, filter]);

  async function discoverGoogle() {
    setBusy('google-discover');
    setNotice(null);
    try {
      const response = await fetch('/api/orchestration/extensions/discover', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ authMode: 'oauth', authProvider: 'google' }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        const code = body?.error?.code;
        const text =
          code === 'OAUTH_NOT_CONNECTED'
            ? 'Conecta primero la cuenta de Google antes de descubrir herramientas.'
            : code === 'OAUTH_REAUTH_REQUIRED'
              ? 'La conexión de Google caducó; vuelve a conectar la cuenta.'
              : code === 'GOOGLE_SCOPES_MISSING'
                ? 'La cuenta no concedió los scopes necesarios. Reconecta y acepta los permisos de lectura.'
                : code === 'MCP_NO_READ_ONLY_TOOLS'
                  ? 'Google no expuso herramientas de solo lectura.'
                  : 'No se pudo descubrir el catálogo de Google.';
        throw new Error(text);
      }
      const packs = Array.isArray(body.extensions) ? body.extensions.length : 0;
      const tools = Array.isArray(body.tools) ? body.tools.length : 0;
      setNotice({
        kind: 'ok',
        text: `Registrados ${packs} pack(s) de Google con ${tools} herramienta(s) de solo lectura.`,
      });
      void loadConnectors();
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'No se pudo descubrir el catálogo de Google.',
      });
    } finally {
      setBusy(null);
    }
  }

  async function disconnectGoogle() {
    if (
      !window.confirm(
        '¿Desconectar Google Workspace? Los agentes dejarán de usar sus herramientas hasta reconectar la cuenta.',
      )
    ) {
      return;
    }
    setBusy('google-disconnect');
    setNotice(null);
    try {
      const response = await fetch('/api/oauth/google/disconnect', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) throw new Error('disconnect_failed');
      await loadGoogle();
      setNotice({
        kind: 'ok',
        text: body.remoteGrantRevoked
          ? 'Conexión eliminada y consentimiento revocado en Google.'
          : 'Conexión eliminada del workspace.',
      });
    } catch {
      setNotice({
        kind: 'error',
        text: 'No se pudo desconectar la cuenta. Revisa tu rol o inténtalo de nuevo.',
      });
    } finally {
      setBusy(null);
    }
  }

  async function activateDo() {
    setBusy('do-activate');
    setNotice(null);
    try {
      const response = await fetch('/api/integrations/digitalocean/provision', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        const code = body?.error?.code ?? 'provision_failed';
        const reason = body?.error?.reason ? ` · ${body.error.reason}` : '';
        throw new Error(`${code}${reason}`);
      }
      const next = await loadDo();
      if (next?.active) void loadProviders();
      setNotice({
        kind: 'ok',
        text: body.created
          ? `Integración activa con ${body.tools ?? 0} herramienta(s) de solo lectura.`
          : 'La integración ya estaba activa; no se crearon recursos.',
      });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: `No se pudo activar: ${error instanceof Error ? error.message : 'error desconocido'}`,
      });
    } finally {
      setBusy(null);
    }
  }

  async function verifyDo() {
    setBusy('do-verify');
    setNotice(null);
    try {
      const next = await loadDo();
      if (!next) {
        setNotice({ kind: 'error', text: 'No se pudo verificar el gateway.' });
        return;
      }
      setNotice({
        kind: next.active ? 'ok' : 'info',
        text: next.active
          ? `Gateway activo · ${next.connections.length} app(s) conectada(s).`
          : 'El gateway está inactivo.',
      });
    } finally {
      setBusy(null);
    }
  }

  async function connectProvider(provider: { name: string; displayName: string }) {
    const key = `connect:${provider.name}`;
    setBusy(key);
    setNotice(null);
    setPendingConnection(null);
    try {
      const latest = await loadDo();
      const current = latest?.connections.find((connection) => connection.provider === provider.name);
      if (current?.status === 'active') {
        setNotice({ kind: 'info', text: `${provider.displayName} ya está conectado.` });
        return;
      }

      const response = await fetch('/api/integrations/digitalocean/connections', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ provider: provider.name }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        const code = body?.error?.code ?? 'connect_failed';
        const detail = body?.error?.message ? `: ${body.error.message}` : '';
        throw new Error(`${code}${detail}`);
      }

      const after = await loadDo();
      const updated = after?.connections.find((connection) => connection.provider === provider.name);
      if (updated?.status === 'active') {
        setPendingConnection(null);
        setNotice({ kind: 'ok', text: `${provider.displayName} conectado.` });
        return;
      }

      if (body.connectUrl) {
        setPendingConnection({
          provider: provider.name,
          displayName: provider.displayName,
          connectUrl: body.connectUrl,
          verificationCode: body.verificationCode ?? null,
        });
        setNotice({
          kind: 'info',
          text: body.existing
            ? `Autorización pendiente de ${provider.displayName}. Abre el enlace para terminarla.`
            : `Enlace generado para ${provider.displayName}. Compáralo con el código antes de autorizar.`,
        });
      } else {
        setNotice({
          kind: 'info',
          text: `Autorización pendiente de ${provider.displayName}.`,
        });
        void loadDo();
      }
    } catch (error) {
      setNotice({
        kind: 'error',
        text: `No se pudo conectar: ${error instanceof Error ? error.message : 'error desconocido'}`,
      });
    } finally {
      setBusy(null);
    }
  }

  async function disconnectProvider(connection: DoConnection) {
    const name = providerName(connection.provider);
    if (!window.confirm(`¿Desconectar ${name}? Los agentes dejarán de usar sus herramientas.`)) return;
    setBusy(`disconnect:${connection.provider}`);
    setNotice(null);
    try {
      const params = new URLSearchParams({ provider: connection.provider, connectionId: connection.id });
      const response = await fetch(
        `/api/integrations/digitalocean/connections?${params.toString()}`,
        {
          method: 'DELETE',
          cache: 'no-store',
          credentials: 'include',
          headers: authHeaders(),
        },
      );
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) throw new Error('disconnect_failed');
      await loadDo();
      setNotice({ kind: 'ok', text: `Conexión de ${name} eliminada en DigitalOcean.` });
    } catch {
      setNotice({ kind: 'error', text: 'No se pudo desconectar el proveedor.' });
    } finally {
      setBusy(null);
    }
  }

  async function setConnectorEnabled(connector: McpConnector, enabled: boolean) {
    if (
      !enabled &&
      !window.confirm(
        `¿Desconectar ${connector.name}? Los agentes dejarán de usar sus herramientas hasta reconectarlo.`,
      )
    ) {
      return;
    }
    setBusy(`connector:${connector.extensionId}`);
    setNotice(null);
    try {
      const response = await fetch('/api/orchestration/extensions/connectors', {
        method: 'PATCH',
        cache: 'no-store',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ extensionId: connector.extensionId, enabled }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        throw new Error(body?.error?.message || 'No se pudo actualizar el conector.');
      }
      setConnectors((current) =>
        current.map((item) =>
          item.extensionId === connector.extensionId ? { ...item, enabled } : item,
        ),
      );
      setNotice({
        kind: 'ok',
        text: enabled ? `${connector.name} conectado.` : `${connector.name} desconectado.`,
      });
    } catch (error) {
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'No se pudo actualizar el conector.',
      });
    } finally {
      setBusy(null);
    }
  }

  function openCustom() {
    setCustomName('');
    setCustomKey('');
    setCustomEndpoint('');
    setCustomError('');
    setCustomOpen(true);
  }

  async function submitCustom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = customName.trim();
    const endpointUrl = customEndpoint.trim();
    const key = (customKey.trim() || slugify(name)).toLowerCase();

    if (!name || !endpointUrl) {
      setCustomError('El nombre y el endpoint son obligatorios.');
      return;
    }
    if (!/^https:\/\//i.test(endpointUrl)) {
      setCustomError('El endpoint debe ser una URL HTTPS.');
      return;
    }
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(key)) {
      setCustomError(
        'El identificador debe tener entre 2 y 41 caracteres: minúsculas, números o guiones.',
      );
      return;
    }

    setCustomBusy(true);
    setCustomError('');
    try {
      const response = await fetch('/api/orchestration/extensions/discover', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ key, name, endpointUrl, authMode: 'none' }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        throw new Error(body?.error?.message || body?.error?.code || 'No se pudo añadir el conector.');
      }
      setCustomOpen(false);
      setNotice({
        kind: 'ok',
        text: `${name} añadido con ${Array.isArray(body.tools) ? body.tools.length : 0} herramienta(s).`,
      });
      void loadConnectors();
    } catch (error) {
      setCustomError(
        error instanceof Error ? error.message : 'No se pudo añadir el conector.',
      );
    } finally {
      setCustomBusy(false);
    }
  }

  const googleConfigured = google?.configured !== false;
  const googleConnected = google?.connected === true;
  const googleNeedsReauth =
    google?.status === 'reauth_required' || google?.status === 'error' || google?.status === 'expired';

  const googleBadge = googleLoading
    ? { tone: 'neutral' as const, label: 'Consultando' }
    : !google
      ? { tone: 'neutral' as const, label: 'Sin datos' }
      : !googleConfigured
        ? { tone: 'neutral' as const, label: 'No configurado' }
        : googleConnected
          ? { tone: 'connected' as const, label: 'Conectado' }
          : googleNeedsReauth
            ? { tone: 'pending' as const, label: 'Requiere reconexión' }
            : { tone: 'neutral' as const, label: 'No conectado' };

  const doActive = doStatus?.active === true;

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-border/60 bg-surface/40">
        <header className="border-b border-border/50 px-4 py-4 md:px-5">
          <h2 className={cn(avrilTypography.card, 'text-base text-foreground')}>Conectados</h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
            Apps y servidores MCP que tus agentes pueden usar. Las herramientas de escritura siempre piden
            aprobación.
          </p>
        </header>

        <div className="divide-y divide-border/40 px-4 md:px-5">
          {SHOW_GOOGLE_WORKSPACE ? (
          <div className="flex flex-wrap items-start justify-between gap-3 py-4">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <ConnectorMark icon={Globe} active={googleConnected} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-foreground">Google Workspace</p>
                  <StatusPill tone={googleBadge.tone}>{googleBadge.label}</StatusPill>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {googleLoading
                    ? 'Consultando conexión…'
                    : !google
                      ? 'No se pudo consultar la conexión de Google.'
                      : !googleConfigured
                        ? `Google Workspace directo no está configurado${
                            google.missing.length ? ` (falta ${google.missing.join(', ')})` : ''
                          }.`
                        : googleConnected
                          ? `Packs MCP de solo lectura (Gmail, Drive, Calendar)${
                              google.accountLabel ? ` · ${google.accountLabel}` : ''
                            }.`
                          : googleNeedsReauth
                            ? 'La conexión caducó o fue revocada. Vuelve a conectar la cuenta.'
                            : 'Conecta una cuenta de Google para habilitar packs MCP de solo lectura.'}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {googleConfigured && canManage && !googleLoading ? (
                <a
                  href="/api/oauth/google/start"
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors',
                    googleConnected || googleNeedsReauth
                      ? 'border border-border/70 text-foreground hover:bg-surface-raised'
                      : 'bg-brand text-white hover:bg-brand-dim',
                  )}
                >
                  {googleConnected || googleNeedsReauth ? (
                    <>
                      <RefreshCw size={12} /> Reconectar
                    </>
                  ) : (
                    <>
                      <Plug size={12} /> Conectar
                    </>
                  )}
                </a>
              ) : null}
              {googleConnected && canManage ? (
                <RowMenu
                  label="Más acciones de Google Workspace"
                  items={[
                    {
                      label: busy === 'google-discover' ? 'Descubriendo…' : 'Descubrir herramientas',
                      onSelect: () => void discoverGoogle(),
                      disabled: busy !== null,
                    },
                    {
                      label: 'Desconectar cuenta',
                      onSelect: () => void disconnectGoogle(),
                      danger: true,
                      disabled: busy !== null,
                    },
                  ]}
                />
              ) : null}
            </div>
          </div>
          ) : null}

          <div className="flex flex-wrap items-start justify-between gap-3 py-4">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <ConnectorMark icon={Cloud} active={doActive} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-foreground">DigitalOcean Action Gateway</p>
                  {doLoading ? (
                    <StatusPill>Consultando</StatusPill>
                  ) : doStatus ? (
                    <StatusPill tone={doActive ? 'connected' : 'neutral'}>
                      {doActive ? 'Activo' : 'Inactivo'}
                    </StatusPill>
                  ) : (
                    <StatusPill>Sin datos</StatusPill>
                  )}
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {doLoading
                    ? 'Consultando integración…'
                    : doError
                      ? doError
                      : doActive
                        ? `${doStatus?.connections.length ?? 0} app(s) conectada(s) · ${
                            doStatus?.connections.length
                              ? doStatus.connections
                                  .map((connection) => providerName(connection.provider))
                                  .join(', ')
                              : 'sin conexiones'
                          }.`
                        : 'Activa el gateway para conectar apps de DigitalOcean y usar sus herramientas MCP.'}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {doStatus && !doActive && canManage ? (
                <button
                  type="button"
                  onClick={() => void activateDo()}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-brand-dim disabled:opacity-50"
                >
                  {busy === 'do-activate' ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Power size={12} />
                  )}
                  {busy === 'do-activate' ? 'Activando…' : 'Activar'}
                </button>
              ) : null}
              {doActive && canManage ? (
                <button
                  type="button"
                  onClick={() => void verifyDo()}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border/70 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-raised disabled:opacity-50"
                >
                  <RefreshCw size={12} className={busy === 'do-verify' ? 'animate-spin' : undefined} />
                  {busy === 'do-verify' ? 'Verificando…' : 'Verificar'}
                </button>
              ) : null}
            </div>
          </div>

          {(doStatus?.connections ?? []).map((connection) => {
            const name = providerName(connection.provider);
            const tone = CONNECTION_TONE[connection.status] ?? 'neutral';
            const label = CONNECTION_LABEL[connection.status] ?? connection.status;
            const retry = connection.status === 'pending' || connection.status === 'expired' || connection.status === 'error';
            return (
              <div
                key={connection.id}
                className="flex flex-wrap items-start justify-between gap-3 py-4"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <ConnectorMark
                    icon={resolveConnectorIcon(connection.provider, name)}
                    label={initials(name)}
                    active={connection.status === 'active'}
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-foreground">{name}</p>
                      <StatusPill tone={tone}>{label}</StatusPill>
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {connection.provider}
                      {connection.status === 'pending'
                        ? ' · falta autorizar en DigitalOcean'
                        : connection.status === 'expired'
                          ? ' · la autorización expiró'
                          : connection.status === 'error'
                            ? ' · la conexión devolvió un error'
                            : ' · herramientas MCP de solo lectura'}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  {retry && canManage ? (
                    <button
                      type="button"
                      onClick={() => void connectProvider({ name: connection.provider, displayName: name })}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-brand-dim disabled:opacity-50"
                    >
                      {busy === `connect:${connection.provider}` ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <RefreshCw size={12} />
                      )}
                      Reabrir
                    </button>
                  ) : null}
                  {connection.status === 'active' && canManage ? (
                    <button
                      type="button"
                      onClick={() => void disconnectProvider(connection)}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border/70 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-raised disabled:opacity-50"
                    >
                      {busy === `disconnect:${connection.provider}` ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Unplug size={12} />
                      )}
                      {busy === `disconnect:${connection.provider}` ? 'Desconectando…' : 'Desconectar'}
                    </button>
                  ) : null}
                  {canManage && connection.status !== 'active' ? (
                    <RowMenu
                      label={`Más acciones de ${name}`}
                      items={[
                        {
                          label: 'Desconectar',
                          onSelect: () => void disconnectProvider(connection),
                          danger: true,
                          disabled: busy !== null,
                        },
                      ]}
                    />
                  ) : null}
                </div>
              </div>
            );
          })}

          {connectorsLoading ? (
            <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
              <Loader2 size={13} className="animate-spin" /> Buscando conectores personalizados…
            </div>
          ) : null}

          {!connectorsLoading && connectorsError ? (
            <div className="flex items-center justify-between gap-3 py-4 text-xs text-muted-foreground">
              <span>{connectorsError}</span>
              <button
                type="button"
                onClick={() => void loadConnectors()}
                className="rounded-full border border-border/70 px-2.5 py-1 text-[11px] hover:bg-surface-raised"
              >
                Reintentar
              </button>
            </div>
          ) : null}

          {connectors.map((connector) => {
            const connectorBusy = busy === `connector:${connector.extensionId}`;
            const ConnectorIcon = resolveConnectorIcon(connector.key, connector.name) ?? Plug;
            return (
              <div
                key={connector.extensionId}
                className="flex flex-wrap items-start justify-between gap-3 py-4"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <ConnectorMark icon={ConnectorIcon} active={connector.enabled} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-foreground">{connector.name}</p>
                      <StatusPill tone={connector.enabled ? 'connected' : 'neutral'}>
                        {connector.enabled ? 'Conectado' : 'Desconectado'}
                      </StatusPill>
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {hostLabel(connector.endpointUrl)} · {connector.toolCount} herramienta(s)
                      {connector.writeToolCount > 0
                        ? ` · ${connector.writeToolCount} requieren aprobación`
                        : ' · solo lectura'}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  {connector.canToggle && canManage ? (
                    connector.enabled ? (
                      <button
                        type="button"
                        onClick={() => void setConnectorEnabled(connector, false)}
                        disabled={busy !== null}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border/70 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-raised disabled:opacity-50"
                      >
                        {connectorBusy ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <Unplug size={12} />
                        )}
                        {connectorBusy ? 'Desconectando…' : 'Desconectar'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void setConnectorEnabled(connector, true)}
                        disabled={busy !== null}
                        className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-brand-dim disabled:opacity-50"
                      >
                        {connectorBusy ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <Plug size={12} />
                        )}
                        {connectorBusy ? 'Conectando…' : 'Conectar'}
                      </button>
                    )
                  ) : null}
                </div>
              </div>
            );
          })}

          {!connectorsLoading && !connectorsError && connectors.length === 0 ? (
            <div className="py-4 text-xs text-muted-foreground">
              Sin conectores MCP personalizados todavía. Añade uno con el endpoint de tu servidor.
            </div>
          ) : null}
        </div>

        <footer className="border-t border-border/50 px-4 py-3 md:px-5">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={openCustom}
              disabled={!canManage}
              title={canManage ? undefined : 'Requiere rol admin'}
              className="inline-flex items-center gap-1.5 rounded-full border border-border/70 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus size={13} /> Añadir conector personalizado
            </button>
          </div>
        </footer>
      </section>

      <section className="rounded-2xl border border-border/60 bg-surface/40">
        <header className="border-b border-border/50 px-4 py-4 md:px-5">
          <h2 className={cn(avrilTypography.card, 'text-base text-foreground')}>Añadir apps</h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
            {doActive && providers
              ? `${connectableCount.toLocaleString('es-MX')} apps conectables de ${providers.length.toLocaleString(
                  'es-MX',
                )} servicios en DigitalOcean. Solo lectura; las escrituras requieren aprobación.`
              : 'Apps conectables vía DigitalOcean Action Gateway. Solo lectura; las escrituras requieren aprobación.'}
          </p>
        </header>

        <div className="space-y-3 border-t border-border/50 px-4 py-4 md:px-5">
          <div className="relative">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar apps: gmail, github, notion, slack…"
              aria-label="Buscar apps"
              className="w-full rounded-xl border border-border/70 bg-black/30 py-2 pl-9 pr-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-brand/50"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {FILTERS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => setFilter(entry.id)}
                aria-pressed={filter === entry.id}
                className={cn(
                  'rounded-lg border px-2.5 py-1 text-xs transition-colors',
                  filter === entry.id
                    ? 'border-brand/40 bg-brand/10 text-brand'
                    : 'border-transparent text-muted-foreground hover:bg-surface/60 hover:text-foreground',
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>

          {pendingConnection ? (
            <div className="flex items-start gap-3 rounded-xl border border-step-line bg-step-soft p-3 text-xs">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-step-text">Autoriza {pendingConnection.displayName}</p>
                {pendingConnection.connectUrl ? (
                  <a
                    href={pendingConnection.connectUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-flex items-center gap-1 break-all text-brand underline"
                  >
                    Abrir enlace de conexión <ExternalLink size={11} />
                  </a>
                ) : (
                  <p className="mt-1 text-muted-foreground">
                    No se recibió un enlace nuevo. Vuelve a intentar la conexión.
                  </p>
                )}
                {pendingConnection.verificationCode ? (
                  <p className="mt-1 text-muted-foreground">
                    Código de verificación:{' '}
                    <span className="font-mono text-step-text">{pendingConnection.verificationCode}</span>
                  </p>
                ) : null}
                <p className="mt-1 text-muted-foreground">
                  Compara el código en la página de DigitalOcean antes de aprobar. Avril no guarda este enlace.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingConnection(null)}
                aria-label="Cerrar aviso de autorización"
                className="text-muted-foreground hover:text-foreground"
              >
                <X size={14} />
              </button>
            </div>
          ) : null}

          {doLoading ? (
            <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
              <Loader2 size={13} className="animate-spin" /> Consultando DigitalOcean…
            </div>
          ) : !doStatus ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-black/20 px-3 py-2 text-xs text-muted-foreground">
              <span>{doError || 'No se pudo consultar el gateway de DigitalOcean.'}</span>
              {canManage ? (
                <button
                  type="button"
                  onClick={() => void verifyDo()}
                  className="rounded-full border border-border/70 px-2.5 py-1 text-[11px] hover:bg-surface-raised"
                >
                  Reintentar
                </button>
              ) : null}
            </div>
          ) : !doActive ? (
            <div className="rounded-xl border border-border/60 bg-black/20 p-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle size={15} className="mt-0.5 shrink-0 text-step-text" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-foreground">
                    Activa DigitalOcean Action Gateway para explorar apps
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                    Avril solo habilita herramientas de lectura; las escrituras requieren aprobación humana.
                  </p>
                  {canManage ? (
                    <button
                      type="button"
                      onClick={() => void activateDo()}
                      disabled={busy !== null}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-brand-dim disabled:opacity-50"
                    >
                      {busy === 'do-activate' ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Power size={12} />
                      )}
                      {busy === 'do-activate' ? 'Activando…' : 'Activar integración'}
                    </button>
                  ) : (
                    <p className="mt-1 text-[11px] text-muted-foreground">Requiere rol admin.</p>
                  )}
                </div>
              </div>
            </div>
          ) : providersLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((row) => (
                <div
                  key={row}
                  className="flex items-center gap-3 rounded-xl border border-border/50 bg-black/20 p-3"
                >
                  <div className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-surface-raised" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3 w-32 animate-pulse rounded bg-surface-raised" />
                    <div className="h-2.5 w-56 animate-pulse rounded bg-surface-raised/70" />
                  </div>
                </div>
              ))}
            </div>
          ) : providersError ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-black/20 px-3 py-2 text-xs text-muted-foreground">
              <span>{providersError}</span>
              <button
                type="button"
                onClick={() => void loadProviders()}
                className="rounded-full border border-border/70 px-2.5 py-1 text-[11px] hover:bg-surface-raised"
              >
                Reintentar
              </button>
            </div>
          ) : providers === null ? null : (
            <>
              {filteredProviders.length ? (
                <>
                  <div className="space-y-2">
                    {filteredProviders.slice(0, visibleCount).map((provider) => {
                      const connection = connectionByProvider.get(provider.name);
                      const tone = connection ? CONNECTION_TONE[connection.status] ?? 'neutral' : null;
                      const connectionLabel = connection
                        ? CONNECTION_LABEL[connection.status] ?? connection.status
                        : null;
                      const providerBusy = busy === `connect:${provider.name}`;
                      const retryable =
                        connection?.status === 'pending' ||
                        connection?.status === 'expired' ||
                        connection?.status === 'error';
                      return (
                        <div
                          key={provider.name}
                          className="flex flex-wrap items-start gap-3 rounded-xl border border-border/60 bg-black/20 p-3"
                        >
                          <ConnectorMark
                            icon={resolveConnectorIcon(provider.name, provider.displayName)}
                            label={initials(provider.displayName)}
                            active={Boolean(connection)}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-medium text-foreground">{provider.displayName}</p>
                              <StatusPill>{providerAuthLabel(provider)}</StatusPill>
                              {connection && tone && connectionLabel ? (
                                <StatusPill tone={tone}>{connectionLabel}</StatusPill>
                              ) : null}
                            </div>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                              {providerDescription(provider)}
                            </p>
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                            {connection?.status === 'active' ? (
                              canManage ? (
                                <button
                                  type="button"
                                  onClick={() => void disconnectProvider(connection)}
                                  disabled={busy !== null}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-border/70 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-raised disabled:opacity-50"
                                >
                                  {busy === `disconnect:${connection.provider}` ? (
                                    <Loader2 size={12} className="animate-spin" />
                                  ) : (
                                    <Unplug size={12} />
                                  )}
                                  {busy === `disconnect:${connection.provider}`
                                    ? 'Desconectando…'
                                    : 'Desconectar'}
                                </button>
                              ) : (
                                <Check size={14} className="text-mint-text" aria-label="Conectado" />
                              )
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  void connectProvider({
                                    name: provider.name,
                                    displayName: provider.displayName,
                                  })
                                }
                                disabled={!provider.connectable || busy !== null || !canManage}
                                title={
                                  !canManage
                                    ? 'Requiere rol admin'
                                    : !provider.connectable
                                      ? REASON_LABEL[provider.reason] ?? 'No disponible'
                                      : undefined
                                }
                                className={cn(
                                  'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                                  retryable
                                    ? 'bg-brand text-white hover:bg-brand-dim'
                                    : 'border border-border/70 text-foreground hover:bg-surface-raised',
                                )}
                              >
                                {providerBusy ? (
                                  <Loader2 size={12} className="animate-spin" />
                                ) : retryable ? (
                                  <RefreshCw size={12} />
                                ) : (
                                  <Plug size={12} />
                                )}
                                {providerBusy
                                  ? 'Conectando…'
                                  : retryable
                                    ? 'Reabrir'
                                    : 'Conectar'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {filteredProviders.length > visibleCount ? (
                    <button
                      type="button"
                      onClick={() => setVisibleCount((count) => count + 24)}
                      className="w-full rounded-full border border-border/70 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-surface-raised hover:text-foreground"
                    >
                      Mostrar más ({filteredProviders.length - visibleCount})
                    </button>
                  ) : null}
                </>
              ) : (
                <div className="rounded-xl border border-border/60 bg-black/20 px-3 py-4 text-center text-xs text-muted-foreground">
                  {query || filter !== 'all'
                    ? 'Sin resultados para tu búsqueda.'
                    : 'No hay apps conectables en el catálogo.'}
                </div>
              )}
            </>
          )}

          <p className="text-[11px] leading-relaxed text-muted-foreground">
            El token de DigitalOcean y las credenciales de cada app nunca llegan al navegador. Las
            escrituras y <span className="font-mono">action_code</span> están bloqueadas por política.
          </p>
        </div>
      </section>

      {customOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !customBusy) setCustomOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="custom-connector-title"
            className="w-full max-w-md rounded-2xl border border-border/70 bg-surface-raised p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="custom-connector-title" className={cn(avrilTypography.card, 'text-base text-foreground')}>
                  Añadir conector MCP
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Avril descubre las herramientas del servidor por HTTPS. Las de escritura quedan con
                  aprobación humana.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustomOpen(false)}
                disabled={customBusy}
                aria-label="Cerrar"
                className="text-muted-foreground hover:text-foreground disabled:opacity-40"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={submitCustom} className="mt-4 space-y-3">
              <label className="block space-y-1.5">
                <span className="text-[10px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
                  Nombre
                </span>
                <input
                  autoFocus
                  value={customName}
                  onChange={(event) => setCustomName(event.target.value)}
                  maxLength={80}
                  placeholder="Mi servidor MCP"
                  disabled={customBusy}
                  className="w-full rounded-lg border border-border/70 bg-black/30 px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-brand/50 disabled:opacity-60"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-[10px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
                  Identificador
                </span>
                <input
                  value={customKey}
                  onChange={(event) => setCustomKey(event.target.value)}
                  maxLength={41}
                  placeholder="mi-servidor"
                  disabled={customBusy}
                  className="w-full rounded-lg border border-border/70 bg-black/30 px-3 py-2 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-brand/50 disabled:opacity-60"
                />
                <span className="block text-[10px] text-muted-foreground">
                  Opcional; se genera a partir del nombre. Minúsculas, números y guiones.
                </span>
              </label>
              <label className="block space-y-1.5">
                <span className="text-[10px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
                  Endpoint HTTPS
                </span>
                <input
                  type="url"
                  value={customEndpoint}
                  onChange={(event) => setCustomEndpoint(event.target.value)}
                  placeholder="https://mcp.ejemplo.com/mcp"
                  disabled={customBusy}
                  className="w-full rounded-lg border border-border/70 bg-black/30 px-3 py-2 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-brand/50 disabled:opacity-60"
                />
              </label>
              {customError ? (
                <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                  {customError}
                </p>
              ) : null}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCustomOpen(false)}
                  disabled={customBusy}
                  className="rounded-full border border-border/70 px-3 py-2 text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={customBusy}
                  className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-brand-dim disabled:opacity-50"
                >
                  {customBusy ? <Loader2 size={12} className="animate-spin" /> : null}
                  {customBusy ? 'Conectando…' : 'Añadir conector'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {notice ? (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={cn(
            'fixed bottom-6 right-6 z-50 flex max-w-sm items-start gap-3 rounded-xl border px-4 py-3 text-xs shadow-2xl',
            notice.kind === 'error'
              ? 'border-danger/40 bg-surface-raised text-danger'
              : notice.kind === 'ok'
                ? 'border-mint-line bg-surface-raised text-mint-text'
                : 'border-brand/30 bg-surface-raised text-foreground',
          )}
        >
          <p className="flex-1 leading-relaxed">{notice.text}</p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Cerrar aviso"
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X size={13} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
