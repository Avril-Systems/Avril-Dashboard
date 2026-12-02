export type HomeLanguage = 'en' | 'es';

/**
 * Copy for the private Home (`/home`). Self-contained so the app shell does not
 * depend on the marketing language provider.
 */
export const homeCopy = {
  en: {
    eyebrow: 'Home',
    title: 'My organizations',
    subtitle:
      'Every organization is an office with its own team of agents. Open one to direct the work.',
    create: 'Create organization',
    open: 'Open organization',
    refresh: 'Refresh',
    loading: 'Loading your organizations…',
    errorTitle: 'We could not load your organizations',
    retry: 'Try again',
    emptyTitle: 'No organizations yet',
    emptyBody:
      'An organization starts in the founder flow: describe the company and Avril opens the office with a team of agents.',
    emptyCta: 'Create organization',
    organization: 'organization',
    organizations: 'organizations',
    searchPlaceholder: 'Search by name…',
    clearSearch: 'Clear search',
    filtersLabel: 'Filter by status',
    filterAll: 'All',
    filterActive: 'Active',
    filterPending: 'Pending',
    filterFailed: 'Failed',
    sortLabel: 'Sort by',
    sortUpdated: 'Last updated',
    sortName: 'Name',
    noMatchesTitle: 'No matching organizations',
    noMatchesBody: 'Try another name or change the status filter.',
    clearFilters: 'Clear filters',
    of: 'of',
    agent: 'agent',
    agents: 'agents',
    updated: 'Updated',
    untitled: 'Untitled organization',
    demoNote:
      'Shared workspace: every organization in this build is visible to all sign-ins. Per-wallet scoping is still pending.',
    status: {
      queued: 'queued',
      spawning: 'spawning',
      active: 'active',
      failed: 'failed',
      completed: 'completed',
    },
  },
  es: {
    eyebrow: 'Inicio',
    title: 'Mis organizaciones',
    subtitle:
      'Cada organización es una oficina con su propio equipo de agentes. Abre una para dirigir el trabajo.',
    create: 'Crear organización',
    open: 'Abrir organización',
    refresh: 'Actualizar',
    loading: 'Cargando tus organizaciones…',
    errorTitle: 'No pudimos cargar tus organizaciones',
    retry: 'Reintentar',
    emptyTitle: 'Todavía no hay organizaciones',
    emptyBody:
      'Una organización nace en el flujo de fundador: describes la empresa y Avril abre la oficina con un equipo de agentes.',
    emptyCta: 'Crear organización',
    organization: 'organización',
    organizations: 'organizaciones',
    searchPlaceholder: 'Buscar por nombre…',
    clearSearch: 'Limpiar búsqueda',
    filtersLabel: 'Filtrar por estado',
    filterAll: 'Todas',
    filterActive: 'Activas',
    filterPending: 'Pendientes',
    filterFailed: 'Fallidas',
    sortLabel: 'Ordenar por',
    sortUpdated: 'Última actualización',
    sortName: 'Nombre',
    noMatchesTitle: 'No hay coincidencias',
    noMatchesBody: 'Prueba con otro nombre o cambia el filtro de estado.',
    clearFilters: 'Limpiar filtros',
    of: 'de',
    agent: 'agente',
    agents: 'agentes',
    updated: 'Actualizada',
    untitled: 'Organización sin nombre',
    demoNote:
      'Workspace compartido: en esta versión todas las organizaciones son visibles para cualquier sesión. Falta el filtrado por wallet.',
    status: {
      queued: 'en cola',
      spawning: 'creando',
      active: 'activa',
      failed: 'fallida',
      completed: 'completada',
    },
  },
} as const;

export type HomeCopy = (typeof homeCopy)[HomeLanguage];
