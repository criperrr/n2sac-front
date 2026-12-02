/**
 * Offline Deterministic Mock Bootstrap for n²sac Android / WebView Performance Testing.
 *
 * Injected via CDP `Page.addScriptToEvaluateOnNewDocument` by `adb_perf_harness.py --mock-fixture <preset>`.
 * Replaces `__N2SAC_MOCK_PRESET__` with one of:
 *   - "boletim-14"       (default: 14 subjects, 4 bimesters)
 *   - "monet-30-presets" (30 saved Monet presets in localStorage + 14 subjects)
 *   - "turma-dev-20"     (20 rich Dev Announcements + 8 classroom announcements + 14 subjects)
 *
 * Guarantees:
 *   1. Authenticated offline session (`nsac_expressive_session_v2`), no real credentials.
 *   2. `has_decided: true` in ranking preferences (prevents RankingConsentModal from blocking UI).
 *   3. `title: "2026 - 3º Ano Informática (INI3A)"` on boletim year (prevents BoletimScreen `y.title.match` crash).
 *   4. `[]` for `/api/v1/feedback` and `/api/v1/feedback/mine` (prevents FeedbackSettings `.map` crash).
 *   5. `n2sac_telemetry_consent_v1 = "denied"` and `answered: true` for surveys (zero blocking modals).
 */
(function installN2sacPerfMock() {
  'use strict';

  const PRESET = '__N2SAC_MOCK_PRESET__';
  if (window.__N2SAC_MOCK_INSTALLED__ === PRESET) return;
  window.__N2SAC_MOCK_INSTALLED__ = PRESET;

  const NOW_ISO = '2026-11-15T14:30:00.000Z';
  const ACCOUNT_ID = 999001;
  const CLASS_CODE = 'INI3A';

  // ---------------------------------------------------------------------------
  // 1. Seed localStorage (Session, Consent, Theme, Monet Presets)
  // ---------------------------------------------------------------------------
  const SESSION = {
    account_id: ACCOUNT_ID,
    nsac_email: 'perf.mock@unesp.br',
    class_code: CLASS_CODE,
    token: 'offline-perf-mock-token-v1',
    expires_at: '2099-01-01T00:00:00.000Z',
  };

  const PALETTE_STYLES = [
    'tonal_spot',
    'vibrant',
    'expressive',
    'fidelity',
    'content',
    'neutral',
    'monochrome',
    'rainbow',
    'fruit_salad',
  ];

  const SEED_HEXES = [
    '#6750A4', '#386A20', '#0061A4', '#984061', '#7D5700',
    '#006A6A', '#BA1A1A', '#4C5C92', '#8F4C38', '#006874',
    '#6E5E00', '#9A25AE', '#006E1C', '#005AC1', '#B3261E',
    '#526527', '#7F5700', '#00687B', '#7B4E7F', '#3A693B',
    '#68548E', '#9C4146', '#2B638B', '#6D5E0F', '#006A60',
    '#8E4957', '#4E5B92', '#7E5700', '#006C4C', '#904D00',
  ];

  function buildMonetPresets(count) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const idx = String(i + 1).padStart(2, '0');
      out.push({
        id: `mock-preset-${idx}`,
        name: `Monet Preset ${idx}`,
        seedHex: SEED_HEXES[i % SEED_HEXES.length],
        paletteStyle: PALETTE_STYLES[i % PALETTE_STYLES.length],
        contrastLevel: (i % 3) * 0.25,
        monetChromaScale: 0.9 + (i % 4) * 0.1,
        monetHueShift: ((i % 5) - 2) * 12,
        monetToneShift: ((i % 3) - 1) * 4,
        monetHarmonizeGrades: i % 2 === 0,
        createdAt: new Date(Date.UTC(2026, 9, 1 + (i % 28), 12, i, 0)).toISOString(),
      });
    }
    return out;
  }

  try {
    localStorage.setItem('nsac_expressive_session_v2', JSON.stringify(SESSION));
    localStorage.setItem('n2sac_telemetry_consent_v1', 'denied');

    // Ensure Material You is active for Monet stress & consistent M3 rendering
    const existingThemeRaw = localStorage.getItem('nsac_expressive_theme_v2');
    if (!existingThemeRaw || PRESET === 'monet-30-presets') {
      localStorage.setItem(
        'nsac_expressive_theme_v2',
        JSON.stringify({
          designSystem: 'material-you',
          mode: 'dark',
          seedHex: '#6750A4',
          paletteStyle: 'tonal_spot',
          contrastLevel: 0,
          monetChromaScale: 1,
          monetHueShift: 0,
          monetToneShift: 0,
          monetHarmonizeGrades: true,
          useSystemDynamicColor: false,
          avatarShape: 'circle',
          iconShape: 'squircle',
        })
      );
    }

    const presetCount = PRESET === 'monet-30-presets' ? 30 : 4;
    localStorage.setItem('nsac_saved_monet_presets_v1', JSON.stringify(buildMonetPresets(presetCount)));
  } catch (_) {
    // Ignore storage quota errors in restricted contexts
  }

  // ---------------------------------------------------------------------------
  // 2. Deterministic Mock Data Builders
  // ---------------------------------------------------------------------------
  const SUBJECTS_14 = [
    'Algoritmos e Programação',
    'Banco de Dados II',
    'Desenvolvimento Web',
    'Engenharia de Software',
    'Redes de Computadores',
    'Sistemas Operacionais',
    'Matemática III',
    'Física III',
    'Química III',
    'Língua Portuguesa',
    'Literatura Brasileira',
    'Língua Inglesa',
    'História Contemporânea',
    'Filosofia e Ética',
  ];

  function buildBoletimData() {
    const grades = SUBJECTS_14.map((subjectName, idx) => {
      const bimesters = [1, 2, 3, 4].map((b) => {
        const base = 6.2 + ((idx * 7 + b * 3) % 38) / 10;
        const grade = Math.min(10.0, Math.round(base * 10) / 10);
        const classAvg = Math.min(9.5, Math.round((6.0 + ((idx * 5 + b * 2) % 28) / 10) * 10) / 10);
        const isLow = grade < 6.0;
        return {
          bimester: b,
          personal: {
            grade,
            absences: (idx + b) % 4,
            recovery: isLow,
            recovered: isLow && b % 2 === 0,
            ...(isLow ? { recoveryCode: b % 2 === 0 ? 'SAT' : 'INS', recoveryMessage: b % 2 === 0 ? 'Satisfatório' : 'Insatisfatório' } : {}),
          },
          class: {
            averageGrade: classAvg,
          },
        };
      });
      const avg = Math.round((bimesters.reduce((acc, x) => acc + (x.personal.grade || 0), 0) / 4) * 10) / 10;
      const totalAbsences = bimesters.reduce((acc, x) => acc + x.personal.absences, 0);
      return {
        subjectName,
        results: { grade: avg, totalAbsences },
        bimesters,
      };
    });

    const bimestersMetrics = [1, 2, 3, 4].map((b) => {
      const userAvg =
        Math.round(
          (grades.reduce((acc, g) => acc + (g.bimesters[b - 1].personal.grade || 0), 0) / grades.length) * 100
        ) / 100;
      const classAvg =
        Math.round(
          (grades.reduce((acc, g) => acc + (g.bimesters[b - 1].class.averageGrade || 0), 0) / grades.length) * 100
        ) / 100;
      const totalAbsences = grades.reduce((acc, g) => acc + g.bimesters[b - 1].personal.absences, 0);
      return { userAverage: userAvg, classAverage: classAvg, totalAbsences };
    });

    return {
      warning: false,
      userCurrentYear: 2026,
      data: [
        {
          title: '2026 - 3º Ano Informática (INI3A)',
          year: 2026,
          status: 'Em andamento',
          grades,
          bimestersMetrics,
        },
      ],
    };
  }

  function buildClassroomOverview() {
    const annCount = PRESET === 'turma-dev-20' ? 8 : 4;
    const categories = ['prova', 'trabalho', 'evento', 'aviso'];
    const announcements = Array.from({ length: annCount }, (_, i) => ({
      id: 100 + i,
      room_id: 31,
      author_id: ACCOUNT_ID,
      author_label: 'Representante INI3A',
      author_avatar_url: null,
      is_mine: i === 0,
      category: categories[i % categories.length],
      title: `Aviso da Turma #${i + 1} — Entrega e Revisão`,
      body: `Detalhes completos do aviso #${i + 1} para a turma INI3A. Revise os exercícios do bimestre e confirme sua presença na atividade de laboratório.`,
      event_date: `2026-11-${String(16 + (i % 12)).padStart(2, '0')}`,
      pinned: i === 0,
      notify_push: false,
      attachment_url: null,
      read_count: 24 + i,
      read_by_me: i > 1,
      reactions: [
        { emoji: '🔥', count: 5 + i, reacted_by_me: i % 2 === 0 },
        { emoji: '👀', count: 3, reacted_by_me: false },
      ],
      created_at: new Date(Date.UTC(2026, 10, 15 - i, 14, 0, 0)).toISOString(),
      edited_at: null,
      deleted: false,
      rev: 10 + i,
    }));

    return {
      room: {
        id: 31,
        class_code: CLASS_CODE,
        school_year: 2026,
        member_count: 34,
        min_members_required: 5,
        is_functional: true,
        quorum: 10,
        max_representatives: 2,
        max_votes_per_student: 2,
        avatar_url: null,
        banner_url: null,
      },
      am_i_representative: false,
      my_votes: [],
      representatives: [
        {
          account_id: 999002,
          display_label: 'Ana Beatriz',
          avatar_url: null,
          vote_count: 19,
          elected_at: '2026-03-01T12:00:00.000Z',
        },
      ],
      unread_announcements: 2,
      chat: {
        channel_kind: 'chat',
        unread_count: 3,
        last_message_id: 501,
        last_message_preview: 'Alguém tem o slide de Redes?',
        last_sender_label: 'Lucas M.',
        last_message_at: NOW_ISO,
      },
      off_topic: {
        channel_kind: 'off_topic',
        unread_count: 0,
        last_message_id: 601,
        last_message_preview: 'Partiu interclasse amanhã!',
        last_sender_label: 'Gabriel S.',
        last_message_at: NOW_ISO,
      },
      announcements,
      next_announcements_rev: 99,
    };
  }

  function buildDevAnnouncements() {
    const count = PRESET === 'turma-dev-20' ? 20 : 6;
    const tags = ['release', 'feature', 'perf', 'fix', 'design'];
    const items = Array.from({ length: count }, (_, i) => ({
      id: 2000 + i,
      author_account_id: 1,
      author_name: 'Equipe n²sac',
      author_avatar_url: null,
      author_role: 'dev',
      author_tags: [
        {
          slug: 'dev',
          label: 'DEV',
          description: 'Desenvolvedor do n²sac',
          color_hex: '#6750A4',
          priority: 100,
        },
      ],
      author_can_open_profile: false,
      title: `Atualização de Performance & M3 #${count - i}`,
      body: `Nota técnica #${count - i}: otimizações de compositor WebView, redução de RecalcStyle em listas longas e suporte aprimorado a paletas Material You (Monet).`,
      tag: tags[i % tags.length],
      version_tag: `v2.${20 - (i % 15)}.0`,
      highlights: [
        'Redução de jank em scroll rápido no Boletim e Anúncios',
        'Presets Monet computados off-thread em Web Worker',
        'Menor uso de memória GL mtrack em dispositivos low-end',
      ],
      pinned: i === 0,
      image_data_url: null,
      read_by_me: i > 2,
      read_count: 140 + i * 3,
      comment_count: i % 5,
      reactions: [
        { emoji: '🚀', count: 18 + (i % 7), reacted_by_me: i % 2 === 0 },
        { emoji: '❤️', count: 11 + (i % 4), reacted_by_me: false },
      ],
      poll_options:
        i % 3 === 0
          ? [
              { id: 3000 + i * 2, label: 'Material You', votes: 42, voted_by_me: true },
              { id: 3001 + i * 2, label: 'Editorial Padrão', votes: 15, voted_by_me: false },
            ]
          : [],
      created_at: new Date(Date.UTC(2026, 10, 15 - (i % 14), 10, 0, 0)).toISOString(),
      updated_at: new Date(Date.UTC(2026, 10, 15 - (i % 14), 10, 0, 0)).toISOString(),
    }));

    return {
      items,
      unread_count: 3,
      can_publish: false,
    };
  }

  const BOLETIM_DATA = buildBoletimData();
  const CLASSROOM_DATA = buildClassroomOverview();
  const DEV_ANNOUNCEMENTS_DATA = buildDevAnnouncements();

  const MOCK_ROUTES = {
    account: {
      account_id: ACCOUNT_ID,
      nsac_email: SESSION.nsac_email,
      class_code: CLASS_CODE,
      has_fcm_token: true,
      discord_id: null,
      active: true,
      created_at: '2026-02-01T10:00:00.000Z',
      updated_at: NOW_ISO,
    },
    profile: {
      account_id: ACCOUNT_ID,
      display_name: 'Estudante Mock',
      nsac_email: SESSION.nsac_email,
      class_code: CLASS_CODE,
      bio: 'Perfil determinístico para benchmark de performance.',
      avatar_url: null,
      banner_url: null,
      followers_count: 12,
      following_count: 10,
      is_me: true,
      tags: [],
    },
    rankingPreferences: {
      account_id: ACCOUNT_ID,
      opted_in: true,
      hide_name: false,
      display_name: 'Estudante Mock',
      show_avatar: true,
      public_profile: true,
      discoverable: true,
      invisible: false,
      show_followers_list: true,
      show_following_list: true,
      has_decided: true,
      updated_at: NOW_ISO,
    },
    notificationPreferences: {
      grades_enabled: true,
      social_enabled: true,
      classroom_enabled: true,
      dev_announcements_enabled: true,
    },
    socialOverview: {
      incoming_requests: [],
      outgoing_requests: [],
      followers_count: 12,
      following_count: 10,
      conversations: [],
      unread_messages_total: 0,
      pending_requests_count: 0,
    },
    home: {
      portalDate: '15/11/2026',
      availableRoutes: ['boletim', 'atrasos', 'saidas', 'ficha-avaliacao'],
      infoLinks: [],
    },
  };

  function okResponse(data, extra) {
    const body = Object.assign({ success: true, data }, extra || {});
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ETag: '"mock-perf-etag-v1"',
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Intercept window.fetch for /api/v1/*
  // ---------------------------------------------------------------------------
  const origFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function mockedFetch(input, init) {
    const urlStr = typeof input === 'string' ? input : input && input.url ? input.url : '';
    const method = ((init && init.method) || (typeof input !== 'string' && input && input.method) || 'GET').toUpperCase();

    if (urlStr.includes('/api/v1/')) {
      const pathOnly = urlStr.split('?')[0];

      if (pathOnly.endsWith('/api/v1/health')) {
        return Promise.resolve(okResponse({ status: 'ok' }));
      }
      if (pathOnly.endsWith('/api/v1/nsac/boletim')) {
        return Promise.resolve(okResponse(BOLETIM_DATA, { next_poll_hint_secs: 300 }));
      }
      if (pathOnly.endsWith('/api/v1/nsac/home')) {
        return Promise.resolve(okResponse(MOCK_ROUTES.home, { next_poll_hint_secs: 300 }));
      }
      if (
        pathOnly.endsWith('/api/v1/nsac/atrasos') ||
        pathOnly.endsWith('/api/v1/nsac/saidas') ||
        pathOnly.endsWith('/api/v1/nsac/ficha-avaliacao')
      ) {
        return Promise.resolve(okResponse([], { next_poll_hint_secs: 300 }));
      }
      if (pathOnly.endsWith('/api/v1/account')) {
        return Promise.resolve(okResponse(MOCK_ROUTES.account));
      }
      if (pathOnly.endsWith('/api/v1/account/profile')) {
        return Promise.resolve(okResponse(MOCK_ROUTES.profile));
      }
      if (pathOnly.endsWith('/api/v1/account/ranking-preferences')) {
        return Promise.resolve(okResponse(MOCK_ROUTES.rankingPreferences));
      }
      if (pathOnly.endsWith('/api/v1/account/notification-preferences')) {
        return Promise.resolve(okResponse(MOCK_ROUTES.notificationPreferences));
      }
      if (pathOnly.endsWith('/api/v1/feedback') || pathOnly.endsWith('/api/v1/feedback/mine')) {
        return Promise.resolve(okResponse([]));
      }
      if (pathOnly.endsWith('/api/v1/social/overview')) {
        return Promise.resolve(okResponse(MOCK_ROUTES.socialOverview));
      }
      if (pathOnly.endsWith('/api/v1/classrooms/me')) {
        return Promise.resolve(okResponse(CLASSROOM_DATA));
      }
      if (pathOnly.endsWith('/api/v1/dev-announcements/unread-count')) {
        return Promise.resolve(okResponse({ unread_count: DEV_ANNOUNCEMENTS_DATA.unread_count }));
      }
      if (pathOnly.endsWith('/api/v1/dev-announcements')) {
        return Promise.resolve(okResponse(DEV_ANNOUNCEMENTS_DATA));
      }
      if (pathOnly.includes('/api/v1/surveys/') && pathOnly.endsWith('/status')) {
        return Promise.resolve(
          okResponse({ survey_id: 'mock', answered: true, answered_at: NOW_ISO })
        );
      }
      if (pathOnly.includes('/api/v1/compare/classrooms')) {
        return Promise.resolve(okResponse({ scope: 'school', items: [], my_class_code: CLASS_CODE }));
      }
      if (pathOnly.endsWith('/api/v1/compare')) {
        return Promise.resolve(
          okResponse({
            scope: 'class',
            bimester: 0,
            sort_by: 'personal_average',
            total_participants: 1,
            my_rank: 1,
            my_entry: null,
            entries: [],
            highlights: [],
          })
        );
      }
      if (method !== 'GET') {
        return Promise.resolve(okResponse({ ok: true }));
      }
      return Promise.resolve(okResponse({}));
    }

    if (origFetch) {
      return origFetch(input, init);
    }
    return Promise.resolve(okResponse({}));
  };

  // ---------------------------------------------------------------------------
  // 4. Silence SSE reconnect noise in offline mock mode
  // ---------------------------------------------------------------------------
  if (typeof window.EventSource !== 'undefined') {
    const OrigEventSource = window.EventSource;
    window.EventSource = function MockedEventSource(url, config) {
      if (typeof url === 'string' && url.includes('/api/v1/')) {
        return {
          url,
          readyState: 1,
          close() {},
          addEventListener() {},
          removeEventListener() {},
          dispatchEvent() {
            return false;
          },
          onopen: null,
          onmessage: null,
          onerror: null,
        };
      }
      return new OrigEventSource(url, config);
    };
  }
})();
