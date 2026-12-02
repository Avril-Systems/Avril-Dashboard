export type HomeLanguage = 'en' | 'es';

/**
 * Copy for the private Home (`/home`). Self-contained so the app shell does not
 * depend on the marketing language provider.
 *
 * Three sections: organizations (live data), connected agents (UI placeholder)
 * and the harness library (catalog of the four native harnesses).
 */
export const homeCopy = {
  en: {
    eyebrow: 'Home',
    workspaceTitle: 'Workspace',
    workspaceSubtitle: 'Organizations, connected agents and the harness library.',
    tabs: {
      organizations: 'Organizations',
      agents: 'Agents',
      harnesses: 'Harnesses',
    },
    common: {
      loading: 'Loading…',
      untitled: 'Untitled organization',
      updated: 'Updated',
      of: 'of',
      status: {
        queued: 'queued',
        spawning: 'spawning',
        active: 'active',
        failed: 'failed',
        completed: 'completed',
      },
    },
    organizations: {
      title: 'My organizations',
      subtitle:
        'Every organization is an office with its own team of agents. Open one to direct the work.',
      open: 'Open organization',
      create: 'Create organization',
      refresh: 'Refresh',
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
      errorTitle: 'We could not load your organizations',
      retry: 'Try again',
      emptyTitle: 'No organizations yet',
      emptyBody:
        'An organization starts in the founder flow: describe the company and Avril opens the office with a team of agents.',
      emptyCta: 'Create organization',
      noMatchesTitle: 'No matching organizations',
      noMatchesBody: 'Try another name or change the status filter.',
      clearFilters: 'Clear filters',
      organization: 'organization',
      organizations: 'organizations',
      agent: 'agent',
      agents: 'agents',
      demoNote:
        'Shared workspace: every organization in this build is visible to all sign-ins. Per-wallet scoping is still pending.',
    },
    agents: {
      title: 'Connected agents',
      subtitle:
        'Agents with their own runtime. Connect one to an organization and it works alongside the native team.',
      note:
        'Connection and management are not available in this build: these cards are the interface, not live connections.',
      notConnected: 'Not connected',
      connect: 'Connect',
      manage: 'Manage',
      items: [
        {
          key: 'openclaw',
          name: 'OpenClaw',
          description: 'Orchestration runtime reached through the OpenClaw bridge.',
        },
        {
          key: 'hermes',
          name: 'Hermes',
          description: 'Runtime for enterprise seats, managed outside Avril.',
        },
        {
          key: 'deepseek',
          name: 'DeepSeek Harness',
          description: 'Agent runtime for DeepSeek harnesses.',
        },
      ],
    },
    harnesses: {
      title: 'Harness library',
      subtitle:
        'Specialized harnesses an organization can staff, or that a connected agent can reuse.',
      note:
        'Harnesses run on the Avril runtime today. Reuse from connected agents is planned.',
      runtimeNative: 'Avril runtime',
      runtimeExternal: 'External agents',
      capabilities: 'Capabilities',
      items: [
        {
          key: 'marketing',
          name: 'Marketing',
          description: 'Turns a brief into researched, fact-checked content — without publishing.',
        },
        {
          key: 'prospecting',
          name: 'Prospecting',
          description:
            'Finds and verifies profiles, prioritizes candidates with evidence and proposes the next step.',
        },
        {
          key: 'b2b',
          name: 'B2B',
          description:
            'Classifies inbound requests, spots missing data and qualifies accounts before a person sends anything.',
        },
        {
          key: 'support',
          name: 'Support',
          description:
            'Triages tickets and incidents, detects severity and prepares the handoff to development.',
        },
      ],
    },
  },
  es: {
    eyebrow: 'Inicio',
    workspaceTitle: 'Espacio de trabajo',
    workspaceSubtitle: 'Organizaciones, agentes conectados y la librería de arneses.',
    tabs: {
      organizations: 'Organizaciones',
      agents: 'Agentes',
      harnesses: 'Arneses',
    },
    common: {
      loading: 'Cargando…',
      untitled: 'Organización sin nombre',
      updated: 'Actualizada',
      of: 'de',
      status: {
        queued: 'en cola',
        spawning: 'creando',
        active: 'activa',
        failed: 'fallida',
        completed: 'completada',
      },
    },
    organizations: {
      title: 'Mis organizaciones',
      subtitle:
        'Cada organización es una oficina con su propio equipo de agentes. Abre una para dirigir el trabajo.',
      open: 'Abrir organización',
      create: 'Crear organización',
      refresh: 'Actualizar',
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
      errorTitle: 'No pudimos cargar tus organizaciones',
      retry: 'Reintentar',
      emptyTitle: 'Todavía no hay organizaciones',
      emptyBody:
        'Una organización nace en el flujo de fundador: describes la empresa y Avril abre la oficina con un equipo de agentes.',
      emptyCta: 'Crear organización',
      noMatchesTitle: 'No hay coincidencias',
      noMatchesBody: 'Prueba con otro nombre o cambia el filtro de estado.',
      clearFilters: 'Limpiar filtros',
      organization: 'organización',
      organizations: 'organizaciones',
      agent: 'agente',
      agents: 'agentes',
      demoNote:
        'Workspace compartido: en esta versión todas las organizaciones son visibles para cualquier sesión. Falta el filtrado por wallet.',
    },
    agents: {
      title: 'Agentes conectados',
      subtitle:
        'Agentes con runtime propio. Conecta uno a una organización y trabaja junto al equipo nativo.',
      note:
        'La conexión y la administración no están disponibles en esta versión: estas tarjetas son la interfaz, no conexiones activas.',
      notConnected: 'Sin conectar',
      connect: 'Conectar',
      manage: 'Administrar',
      items: [
        {
          key: 'openclaw',
          name: 'OpenClaw',
          description: 'Runtime de orquestación alcanzado a través del bridge de OpenClaw.',
        },
        {
          key: 'hermes',
          name: 'Hermes',
          description: 'Runtime para seats empresariales, gestionado fuera de Avril.',
        },
        {
          key: 'deepseek',
          name: 'DeepSeek Harness',
          description: 'Runtime de agentes para arneses de DeepSeek.',
        },
      ],
    },
    harnesses: {
      title: 'Librería de arneses',
      subtitle:
        'Arneses especializados que una organización puede cubrir, o que un agente conectado puede reutilizar.',
      note:
        'Hoy los arneses corren en el runtime nativo de Avril. La reutilización desde agentes conectados está planificada.',
      runtimeNative: 'Runtime de Avril',
      runtimeExternal: 'Agentes externos',
      capabilities: 'Capacidades',
      items: [
        {
          key: 'marketing',
          name: 'Marketing',
          description: 'Convierte un briefing en contenido investigado y verificado, sin publicar nada.',
        },
        {
          key: 'prospecting',
          name: 'Prospección',
          description:
            'Descubre y verifica perfiles, prioriza candidatos con evidencia y propone el siguiente paso.',
        },
        {
          key: 'b2b',
          name: 'B2B',
          description:
            'Clasifica solicitudes entrantes, detecta datos faltantes y califica cuentas antes de que alguien envíe nada.',
        },
        {
          key: 'support',
          name: 'Soporte',
          description:
            'Hace triaje de tickets e incidentes, detecta severidad y prepara el handoff para desarrollo.',
        },
      ],
    },
  },
} as const;

export type HomeCopy = (typeof homeCopy)[HomeLanguage];
