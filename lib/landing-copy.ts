export type Language = 'en' | 'es';

export const copy = {
  en: {
    brand: 'Avril',
    nav: {
      landing: 'Landing',
      opportunityEngine: 'Opportunity Engine',
      signIn: 'Sign in',
      signingIn: 'Signing in…',
    },
    hero: {
      srTitle: 'Avril — Agentic Business OS',
      eyebrow: 'Agentic Business OS',
      title: 'Every agent in your company. One office.',
      subtitle:
        'Organize your agents into a team, direct what they work on, and keep every decision under human control. For companies you’re starting and companies already running.',
      ctaPrimary: 'Open Avril',
      ctaSecondary: 'How Avril works',
      techStack: [
        { name: 'Human.tech', version: 'Identity' },
        { name: 'MCP', version: 'Interop' },
        { name: 'ERC-8004', version: 'Agent registry' },
      ],
    },
    pillars: {
      label: 'The system',
      title: 'Organize. Direct. Operate.',
      items: [
        {
          title: 'Organize',
          description:
            'See your whole agent team in one place: roles, hierarchy, and who reports to whom, company by company.',
          features: [
            'One office per company',
            'Roles and hierarchy',
            'Native and external agents',
            'Human authority at the root',
          ],
        },
        {
          title: 'Direct',
          description:
            'Set the intent, and let the orchestrator route the work — with approvals and guardrails on every sensitive move.',
          features: [
            'Strategic intentions',
            'Orchestrator routing',
            'Approvals and guardrails',
            'Pause, reassign, or stop',
          ],
        },
        {
          title: 'Operate',
          description:
            'Follow every run, read what each agent produced, and bring in agents you already run somewhere else.',
          features: ['Runs and traces', 'Activity results', 'External agents over MCP', 'Agent self-review'],
        },
      ],
    },
    doors: {
      label: 'Who it’s for',
      title: 'A new company or an existing one. Same office.',
      items: [
        {
          title: 'Starting something new',
          description:
            'Avril stays with you from the first idea to a staffed office: define the offer, map the roles, and open the doors with a team of agents already in place.',
          cta: 'Start from an idea',
          href: '/start/idea',
          primary: false,
        },
        {
          title: 'Already running',
          description:
            'Bring the operation you already have. Put each function under an agent, direct the team from one office, and keep humans on every decision that matters.',
          cta: 'Open Avril',
          href: '/home',
          primary: true,
        },
      ],
    },
    optional: {
      label: 'Optional starting points',
      title: 'You don’t have to arrive with an idea — or with a company.',
      items: [
        {
          title: 'Opportunity Engine',
          description: 'Scan market signals and surface business opportunities worth a closer look.',
          cta: 'Explore opportunities',
          href: '/get-started',
        },
        {
          title: 'Business Blueprint',
          description:
            'Turn an opportunity or your own idea into an offer, an audience, and the agent roles needed to run it.',
          cta: 'Build from my idea',
          href: '/start/idea',
        },
      ],
    },
    heritage: {
      eyebrow: 'How we got here',
      title: 'Built while building companies.',
      body:
        'Avril started as a company generator: find the signal, write the blueprint, deploy the company. Building that deploy is what showed us the real work — running a team of agents day after day. Opportunity Engine and Business Blueprint are still here. The operating system is what came next.',
      cta: 'Read the origin story',
      href: '/opportunity-engine',
    },
    opportunityEngine: {
      eyebrow: 'Opportunity Engine',
      title: 'Back soon.',
      body:
        'We’re reorganizing this part of Avril’s story. The original company-building vision — market signals, business blueprints, managed deploy — will live here.',
      back: 'Back to landing',
    },
    pricing: {
      label: 'Pricing',
      title: 'Preview first. Deploy when ready.',
      subtitle:
        'Start with a free opportunity preview. Pay when you want the full blueprint or a managed deploy.',
      plans: [
        { name: 'Preview', price: 'Free', interval: 'preview', description: 'Opportunity cards and blueprint preview.' },
        { name: 'Blueprint', price: '$99', interval: 'one-time', description: 'Full business blueprint export.' },
        { name: 'Managed Launch', price: '$999', interval: 'setup', description: 'Human-supervised agent deployment.' },
        { name: 'Operator', price: '$199', interval: '/ month', description: 'Ongoing operator dashboard access.' },
        { name: 'Studio', price: 'Custom', interval: 'contact', description: 'Multi-company studio workspace.' },
      ],
    },
    footerCta: {
      eyebrow: 'Agentic Business OS',
      title: 'Open your office.',
      description:
        'Organize the team, set the direction, and keep humans on the decisions that matter.',
      ctaPrimary: 'Open Avril',
      ctaSecondary: 'Start from an idea',
    },
    footer: {
      tagline:
        'Avril is an Agentic Business OS: one office to organize, direct, and operate teams of agents.',
      groups: [
        {
          title: 'Product',
          links: [
            { label: 'Agent Office', href: '#pillars' },
            { label: 'Orchestration', href: '#pillars' },
            { label: 'Runs', href: '#pillars' },
            { label: 'Opportunity Engine', href: '/opportunity-engine' },
          ],
        },
        {
          title: 'Company',
          links: [
            { label: 'About', href: '#' },
            { label: 'Blog', href: '#' },
          ],
        },
        {
          title: 'Legal',
          links: [
            { label: 'Privacy Policy', href: '#' },
            { label: 'Terms of Service', href: '#' },
          ],
        },
      ],
      copyright: 'Avril — Agentic Business OS. All rights reserved.',
    },
    flow: {
      backHome: 'Back to home',
      flowLabel: 'Avril · Vibe Founding OS',
      start: {
        title: 'Choose your starting point.',
        subtitle: 'Bring your own idea or let Avril generate market-backed opportunities.',
        cardA: {
          title: 'Generate opportunities',
          description: 'No idea yet? Avril generates 3 opportunity blueprints from market signals.',
        },
        cardB: {
          title: 'Build from my idea',
          description:
            'Already have an idea? Avril turns it into a founder brief and deploy-ready blueprint.',
        },
      },
      idea: {
        eyebrow: 'Founder brief',
        title: 'Tell Avril about your idea.',
        subtitle: 'We turn your input into a founder brief and a deploy-ready business blueprint.',
        fields: {
          companyName: 'Company name',
          rawIdea: 'Your idea',
          targetCustomer: 'Ideal customer',
          problem: 'Problem you solve',
        },
        placeholders: {
          companyName: 'e.g. Signal Desk',
          rawIdea: 'Describe the business you want to build…',
          targetCustomer: 'Who is this for?',
          problem: 'What pain point are you addressing?',
        },
        cta: 'Create founder brief',
        loading: ['Structuring your founder brief…', 'Mapping offer and audience…', 'Assembling deploy-ready blueprint…'],
      },
      opportunity: {
        eyebrow: 'Opportunity generation',
        title: 'Generate your first opportunities.',
        subtitle:
          'Avril generates 3 market-backed opportunity blueprints so you can choose the one with the clearest path to launch.',
        cta: 'Generate opportunities',
        loading: [
          'Analyzing market signals…',
          'Detecting business opportunities…',
          'Assembling deploy-ready blueprints…',
        ],
        resultsEyebrow: '3 opportunities ready',
        resultsTitle: 'Choose your company',
        resultsSubtitle: 'Each card is a market-backed blueprint. Select one to review the full business blueprint.',
      },
      cards: {
        idealCustomer: 'Ideal customer',
        problem: 'Problem',
        initialOffer: 'Initial offer',
        requiredAgents: 'Required agents',
        monetizationSpeed: 'Monetization speed',
        difficulty: 'Difficulty',
        opportunityScore: 'Opportunity score',
        choose: 'Choose this company',
        difficultyLow: 'Low',
        difficultyMedium: 'Medium',
        difficultyHigh: 'High',
      },
      blueprint: {
        eyebrow: 'Business blueprint',
        offer: 'Offer',
        idealCustomer: 'Ideal customer',
        launchSteps: 'First 3 launch steps',
        includedAgents: 'Included agents',
        risks: 'Risks and assumptions',
        deployCost: 'Estimated deploy cost',
        cta: 'Deploy my company',
        back: 'Back to opportunities',
        readyNote: 'Blueprint ready for managed deploy',
      },
      signIn: {
        title: 'Sign in to deploy',
        subtitle:
          'Connect your wallet and sign a message (SIWE) to save this blueprint to your account before payment.',
        queuedTitle: '{company} queued for deploy',
        cta: 'Sign in with wallet',
        connecting: 'Connecting…',
        linking: 'Linking {company} to your wallet…',
        walletNote: 'Human.tech WaaP · wallet signature secures your session',
        restartOpportunity: 'Generate new opportunities',
        restartIdea: 'Start a new idea',
      },
      deploy: {
        eyebrow: 'Managed deploy',
        title: 'Launch',
        subtitle:
          'Choose a deployment plan to activate your agent team. Payment is mocked until Stripe is connected.',
        stripeSubtitle:
          'Choose a deployment plan to activate your agent team. You will complete payment in Stripe test mode.',
        cta: 'Confirm & launch',
        processing: 'Processing…',
        mockNote: 'Mock checkout · Stripe not connected',
        stripeNote: 'Stripe test mode · card 4242 4242 4242 4242',
        popular: 'Recommended',
        plans: {
          blueprint: {
            description: 'Full business blueprint with offer, agents, workflows, and launch plan.',
            features: ['Complete blueprint export', 'Agent role map', 'Risk and cost estimate', 'Email support'],
          },
          'managed-launch': {
            description: 'Human-supervised agent deployment with approval gates and managed cloud.',
            features: ['Managed deploy', 'Human-supervised agents', 'Approval gates', 'Operator onboarding'],
          },
          operator: {
            description: 'Ongoing operator dashboard, monitoring, and agent team supervision.',
            features: ['Operator dashboard', 'Health monitoring', 'Pending decisions inbox', 'Skill suggestions'],
          },
        },
      },
      dashboard: {
        title: 'Your AI-operated company is live.',
        subtitle:
          'Your session is ready. Open Agent Office to talk to each agent; real execution and run status live in Runs.',
        cta: 'Open Agent Office',
        runsCta: 'View runs (Swarmy)',
        restart: 'Start another company',
      },
      creating: {
        title: 'Your AI-operated company is being created.',
        subtitle:
          'You will be able to track active agents, pending decisions, health score, revenue signals, and suggested skills.',
        phases: [
          'Loading business blueprint…',
          'Provisioning human-supervised agents…',
          'Configuring approval gates…',
          'Deploying to managed cloud…',
          'Opening operator dashboard…',
        ],
        nodes: {
          blueprint: 'Blueprint',
          agents: 'Agents',
          gates: 'Gates',
          cloud: 'Cloud',
          dashboard: 'Dashboard',
        },
      },
    },
  },
  es: {
    brand: 'Avril',
    nav: {
      landing: 'Inicio',
      opportunityEngine: 'Motor de oportunidades',
      signIn: 'Iniciar sesión',
      signingIn: 'Iniciando sesión…',
    },
    hero: {
      srTitle: 'Avril — Agentic Business OS',
      eyebrow: 'Agentic Business OS',
      title: 'Todos los agentes de tu empresa. Una oficina.',
      subtitle:
        'Organiza a tus agentes en un equipo, dirige en qué trabajan y mantén cada decisión bajo control humano. Para empresas que empiezas y empresas que ya operan.',
      ctaPrimary: 'Abrir Avril',
      ctaSecondary: 'Cómo funciona Avril',
      techStack: [
        { name: 'Human.tech', version: 'Identidad' },
        { name: 'MCP', version: 'Interoperabilidad' },
        { name: 'ERC-8004', version: 'Registro de agentes' },
      ],
    },
    pillars: {
      label: 'El sistema',
      title: 'Organiza. Dirige. Opera.',
      items: [
        {
          title: 'Organiza',
          description:
            'Ve todo tu equipo de agentes en un solo lugar: roles, jerarquía y quién reporta a quién, empresa por empresa.',
          features: [
            'Una oficina por empresa',
            'Roles y jerarquía',
            'Agentes nativos y externos',
            'Autoridad humana en la raíz',
          ],
        },
        {
          title: 'Dirige',
          description:
            'Define la intención y deja que el orquestador reparta el trabajo, con aprobaciones y guardarraíles en cada movimiento sensible.',
          features: [
            'Intenciones estratégicas',
            'Enrutamiento del orquestador',
            'Aprobaciones y guardarraíles',
            'Pausar, reasignar o detener',
          ],
        },
        {
          title: 'Opera',
          description:
            'Sigue cada ejecución, lee lo que produjo cada agente y conecta agentes que ya corres en otro lado.',
          features: [
            'Ejecuciones y trazas',
            'Resultados por actividad',
            'Agentes externos vía MCP',
            'Auto-revisión del agente',
          ],
        },
      ],
    },
    doors: {
      label: 'Para quién es',
      title: 'Una empresa nueva o una que ya existe. La misma oficina.',
      items: [
        {
          title: 'Empezar algo nuevo',
          description:
            'Avril te acompaña desde la primera idea hasta una oficina con personal: define la oferta, mapea los roles y abre las puertas con un equipo de agentes ya en su sitio.',
          cta: 'Empezar desde una idea',
          href: '/start/idea',
          primary: false,
        },
        {
          title: 'Ya estás operando',
          description:
            'Trae la operación que ya tienes. Pon cada función bajo un agente, dirige al equipo desde una oficina y mantén a las personas en cada decisión que importa.',
          cta: 'Abrir Avril',
          href: '/home',
          primary: true,
        },
      ],
    },
    optional: {
      label: 'Puntos de partida opcionales',
      title: 'No tienes que llegar con una idea — ni con una empresa.',
      items: [
        {
          title: 'Motor de oportunidades',
          description:
            'Escanea señales de mercado y saca a la luz oportunidades de negocio que merecen una mirada más de cerca.',
          cta: 'Explorar oportunidades',
          href: '/get-started',
        },
        {
          title: 'Business Blueprint',
          description:
            'Convierte una oportunidad o tu propia idea en una oferta, una audiencia y los roles de agentes necesarios para operarla.',
          cta: 'Construir desde mi idea',
          href: '/start/idea',
        },
      ],
    },
    heritage: {
      eyebrow: 'Cómo llegamos aquí',
      title: 'Construido construyendo empresas.',
      body:
        'Avril empezó como un generador de empresas: encontrar la señal, escribir el blueprint, desplegar la empresa. Construir ese despliegue fue lo que nos mostró el trabajo real: dirigir un equipo de agentes todos los días. El Motor de oportunidades y el Business Blueprint siguen aquí. El sistema operativo es lo que vino después.',
      cta: 'Leer la historia de origen',
      href: '/opportunity-engine',
    },
    opportunityEngine: {
      eyebrow: 'Motor de oportunidades',
      title: 'Vuelve próximamente.',
      body:
        'Estamos reorganizando esta parte de la historia de Avril. Aquí vivirá la visión original de construir empresas: señales de mercado, business blueprints y deploy gestionado.',
      back: 'Volver al inicio',
    },
    pricing: {
      label: 'Precios',
      title: 'Vista previa gratis. Deploy cuando estés listo.',
      subtitle:
        'Empieza con una vista previa gratuita. Paga cuando quieras el blueprint completo o un deploy gestionado.',
      plans: [
        { name: 'Preview', price: 'Gratis', interval: 'vista previa', description: 'Tarjetas de oportunidad y preview de blueprint.' },
        { name: 'Blueprint', price: '$99', interval: 'pago único', description: 'Export del blueprint de negocio completo.' },
        { name: 'Managed Launch', price: '$999', interval: 'setup', description: 'Deploy de agentes supervisados por humanos.' },
        { name: 'Operator', price: '$199', interval: '/ mes', description: 'Acceso continuo al dashboard operativo.' },
        { name: 'Studio', price: 'Custom', interval: 'contacto', description: 'Workspace studio multi-empresa.' },
      ],
    },
    footerCta: {
      eyebrow: 'Agentic Business OS',
      title: 'Abre tu oficina.',
      description:
        'Organiza al equipo, marca la dirección y mantén a las personas en las decisiones que importan.',
      ctaPrimary: 'Abrir Avril',
      ctaSecondary: 'Empezar desde una idea',
    },
    footer: {
      tagline:
        'Avril es un Agentic Business OS: una oficina para organizar, dirigir y operar equipos de agentes.',
      groups: [
        {
          title: 'Producto',
          links: [
            { label: 'Agent Office', href: '#pillars' },
            { label: 'Orquestación', href: '#pillars' },
            { label: 'Runs', href: '#pillars' },
            { label: 'Motor de oportunidades', href: '/opportunity-engine' },
          ],
        },
        {
          title: 'Compañía',
          links: [
            { label: 'Acerca de', href: '#' },
            { label: 'Blog', href: '#' },
          ],
        },
        {
          title: 'Legal',
          links: [
            { label: 'Política de privacidad', href: '#' },
            { label: 'Términos de servicio', href: '#' },
          ],
        },
      ],
      copyright: 'Avril — Agentic Business OS. Todos los derechos reservados.',
    },
    flow: {
      backHome: 'Volver al inicio',
      flowLabel: 'Avril · Vibe Founding OS',
      start: {
        title: 'Elige tu punto de partida.',
        subtitle: 'Trae tu propia idea o deja que Avril genere oportunidades respaldadas por señales de mercado.',
        cardA: {
          title: 'Generar oportunidades',
          description: '¿Sin idea clara? Avril genera 3 blueprints de oportunidad desde señales de mercado.',
        },
        cardB: {
          title: 'Construir desde mi idea',
          description: '¿Ya tienes una idea? Avril la convierte en founder brief y blueprint listo para deploy.',
        },
      },
      idea: {
        eyebrow: 'Founder brief',
        title: 'Cuéntale a Avril tu idea.',
        subtitle: 'Convertimos tu input en founder brief y blueprint de negocio listo para deploy.',
        fields: {
          companyName: 'Nombre de la empresa',
          rawIdea: 'Tu idea',
          targetCustomer: 'Cliente ideal',
          problem: 'Problema que resuelves',
        },
        placeholders: {
          companyName: 'ej. Signal Desk',
          rawIdea: 'Describe el negocio que quieres construir…',
          targetCustomer: '¿Para quién es?',
          problem: '¿Qué dolor estás resolviendo?',
        },
        cta: 'Crear founder brief',
        loading: [
          'Estructurando tu founder brief…',
          'Mapeando oferta y audiencia…',
          'Armando blueprint listo para deploy…',
        ],
      },
      opportunity: {
        eyebrow: 'Generación de oportunidades',
        title: 'Genera tus primeras oportunidades.',
        subtitle:
          'Avril genera 3 blueprints de oportunidad respaldados por señales de mercado para que elijas el negocio con mejor camino de lanzamiento.',
        cta: 'Generar oportunidades',
        loading: [
          'Analizando señales de mercado…',
          'Detectando oportunidades de negocio…',
          'Armando blueprints listos para deploy…',
        ],
        resultsEyebrow: '3 oportunidades listas',
        resultsTitle: 'Elige tu empresa',
        resultsSubtitle:
          'Cada tarjeta es un blueprint respaldado por mercado. Elige una para revisar el blueprint completo.',
      },
      cards: {
        idealCustomer: 'Cliente ideal',
        problem: 'Problema',
        initialOffer: 'Oferta inicial',
        requiredAgents: 'Agentes necesarios',
        monetizationSpeed: 'Velocidad de monetización',
        difficulty: 'Dificultad',
        opportunityScore: 'Score de oportunidad',
        choose: 'Elegir esta empresa',
        difficultyLow: 'Baja',
        difficultyMedium: 'Media',
        difficultyHigh: 'Alta',
      },
      blueprint: {
        eyebrow: 'Blueprint de negocio',
        offer: 'Oferta',
        idealCustomer: 'Cliente ideal',
        launchSteps: 'Primeros 3 pasos de lanzamiento',
        includedAgents: 'Agentes incluidos',
        risks: 'Riesgos y supuestos',
        deployCost: 'Costo estimado de deploy',
        cta: 'Desplegar mi empresa',
        back: 'Volver a oportunidades',
        readyNote: 'Blueprint listo para deploy gestionado',
      },
      signIn: {
        title: 'Inicia sesión para desplegar',
        subtitle:
          'Conecta tu wallet y firma un mensaje (SIWE) para guardar este blueprint en tu cuenta antes del pago.',
        queuedTitle: '{company} en cola para deploy',
        cta: 'Iniciar sesión con wallet',
        connecting: 'Conectando…',
        linking: 'Vinculando {company} a tu wallet…',
        walletNote: 'Human.tech WaaP · la firma de wallet asegura tu sesión',
        restartOpportunity: 'Generar nuevas oportunidades',
        restartIdea: 'Iniciar una nueva idea',
      },
      deploy: {
        eyebrow: 'Deploy gestionado',
        title: 'Lanzar',
        subtitle:
          'Elige un plan de despliegue para activar tu equipo de agentes. El pago está simulado hasta conectar Stripe.',
        stripeSubtitle:
          'Elige un plan de despliegue para activar tu equipo de agentes. Completarás el pago en modo test de Stripe.',
        cta: 'Confirmar y lanzar',
        processing: 'Procesando…',
        mockNote: 'Checkout simulado · Stripe sin conectar',
        stripeNote: 'Modo test Stripe · tarjeta 4242 4242 4242 4242',
        popular: 'Recomendado',
        plans: {
          blueprint: {
            description: 'Blueprint de negocio completo con oferta, agentes, workflows y plan de lanzamiento.',
            features: ['Export del blueprint completo', 'Mapa de roles de agentes', 'Estimación de riesgos y costos', 'Soporte por email'],
          },
          'managed-launch': {
            description: 'Deploy de agentes supervisados por humanos con approval gates y cloud gestionado.',
            features: ['Deploy gestionado', 'Agentes supervisados', 'Approval gates', 'Onboarding operativo'],
          },
          operator: {
            description: 'Dashboard operativo continuo, monitoreo y supervisión del equipo de agentes.',
            features: ['Dashboard operativo', 'Monitoreo de salud', 'Bandeja de decisiones pendientes', 'Skills sugeridas'],
          },
        },
      },
      dashboard: {
        title: 'Tu empresa operada por IA está activa.',
        subtitle:
          'Tu sesión está lista. Abre Agent Office para hablar con cada agente; la ejecución real y el estado de los runs están en Runs.',
        cta: 'Abrir Agent Office',
        runsCta: 'Ver runs (Swarmy)',
        restart: 'Iniciar otra empresa',
      },
      creating: {
        title: 'Tu empresa operada por IA se está creando.',
        subtitle:
          'Podrás revisar agentes activos, decisiones pendientes, health score, señales de ingreso y skills sugeridas.',
        phases: [
          'Cargando blueprint de negocio…',
          'Provisionando agentes supervisados…',
          'Configurando approval gates…',
          'Desplegando en cloud gestionado…',
          'Abriendo dashboard operativo…',
        ],
        nodes: {
          blueprint: 'Blueprint',
          agents: 'Agentes',
          gates: 'Gates',
          cloud: 'Cloud',
          dashboard: 'Dashboard',
        },
      },
    },
  },
} as const;

export type LandingCopy = (typeof copy)[Language];
