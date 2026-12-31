import {
  CategoryDefinition,
  Edition,
  PriorityTier,
  Story,
  VerificationStatus,
} from '../shared/types';

export type Language = 'en' | 'fr';

export function detectInitialLanguage(): Language {
  if (typeof window === 'undefined') return 'en';
  const params = new URLSearchParams(window.location.search);
  const paramLang = params.get('lang')?.toLowerCase();
  if (paramLang === 'fr' || paramLang === 'en') return paramLang;

  const saved = localStorage.getItem('daily-signal-lang');
  if (saved === 'fr' || saved === 'en') return saved;

  if (navigator.language?.toLowerCase().startsWith('fr')) return 'fr';
  return 'en';
}

const CATEGORY_FR: Record<string, { name: string; description: string }> = {
  'Law, Policy & Regulation': {
    name: 'Lois, Politique & Régulation',
    description: 'Lois adoptées discrètement, décrets, fiscalité, régulation & décisions de justice',
  },
  'AI Industry': {
    name: 'Industrie IA',
    description: 'Modèles frontières, laboratoires IA, agents autonomes, puces & infrastructures',
  },
  'Research & Engineering': {
    name: 'Recherche & Ingénierie',
    description: 'Études, modèles open-weight, benchmarks, code & systèmes',
  },
  'Economics & Markets': {
    name: 'Économie & Marchés',
    description: 'Macroéconomie, Fed, marchés, levées de fonds, startups & business',
  },
  'Geopolitics & World': {
    name: 'Géopolitique & Monde',
    description: 'Affaires mondiales, conflits, diplomatie, OSINT, régulation & énergie',
  },
  'Internet Culture & Viral': {
    name: 'Culture Web & Viral',
    description: 'Tendances en ligne, streamers, dramas viraux & culture internet',
  },
  'Startups & Business': {
    name: 'Startups & Business',
    description: 'Levées de fonds, acquisitions, entreprise & régulation IA',
  },
  'Tech & Culture': {
    name: 'Tech & Culture',
    description: 'Tech grand public, matériel, débats développeurs & moments viraux',
  },
  'Global & Trending': {
    name: 'Monde & Tendances',
    description: 'Grandes tendances hors IA, marchés, sciences & actualité mondiale',
  },
};

export function translateCategoryName(name: string, lang: Language): string {
  if (lang === 'en') return name;
  return CATEGORY_FR[name]?.name || name;
}

export function translateCategoryDesc(cat: CategoryDefinition, lang: Language): string {
  if (lang === 'en') return cat.description;
  return CATEGORY_FR[cat.name]?.description || cat.description;
}

export function localizeStory(story: Story, lang: Language): Story {
  if (lang !== 'fr' || !story.translations?.fr) return story;
  const fr = story.translations.fr;
  return {
    ...story,
    headline: fr.headline || story.headline,
    dek: fr.dek || story.dek,
    summary: fr.summary || story.summary,
    bodyParagraphs:
      fr.bodyParagraphs && fr.bodyParagraphs.length > 0
        ? fr.bodyParagraphs
        : story.bodyParagraphs,
    whyItMatters: fr.whyItMatters || story.whyItMatters,
    keyPoints:
      fr.keyPoints && fr.keyPoints.length > 0 ? fr.keyPoints : story.keyPoints,
    priorityReason: fr.priorityReason || story.priorityReason,
    verificationSummary: fr.verificationSummary || story.verificationSummary,
    explainer: fr.explainer || story.explainer,
    deepAnalysis: fr.deepAnalysis
      ? {
          ...story.deepAnalysis,
          ...fr.deepAnalysis,
          chart: fr.deepAnalysis.chart?.points?.length
            ? fr.deepAnalysis.chart
            : story.deepAnalysis?.chart
              ? {
                  ...story.deepAnalysis.chart,
                  ...(fr.deepAnalysis.chart
                    ? {
                        title: fr.deepAnalysis.chart.title || story.deepAnalysis.chart.title,
                        interpretation:
                          fr.deepAnalysis.chart.interpretation ||
                          story.deepAnalysis.chart.interpretation,
                        keyLevelNote:
                          fr.deepAnalysis.chart.keyLevelNote ||
                          story.deepAnalysis.chart.keyLevelNote,
                      }
                    : {}),
                }
              : undefined,
        }
      : story.deepAnalysis,
  };
}

export function localizeEdition<T extends Edition>(edition: T, lang: Language): T {
  if (lang !== 'fr' || !edition.translations?.fr) return edition;
  const fr = edition.translations.fr;
  return {
    ...edition,
    title: fr.title || edition.title,
    executiveBrief: fr.executiveBrief || edition.executiveBrief,
    topThemes: fr.topThemes && fr.topThemes.length > 0 ? fr.topThemes : edition.topThemes,
    editorialNote: fr.editorialNote || edition.editorialNote,
  };
}

export function formatEditorialDate(dateStr: string | undefined, lang: Language): string {
  const locale = lang === 'fr' ? 'fr-FR' : 'en-US';
  if (!dateStr) {
    return new Date().toLocaleDateString(locale, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
  }
  const parsed = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString(locale, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export function priorityTierLabel(
  tier: PriorityTier,
  lang: Language,
): { label: string; shortLabel: string; className: string } {
  if (lang === 'fr') {
    switch (tier) {
      case 'must_read':
        return { label: 'À Lire En Priorité', shortLabel: 'Priorité #1', className: 'tier-must-read' };
      case 'should_read':
        return { label: 'Important à Lire', shortLabel: 'Important', className: 'tier-should-read' };
      case 'worth_scanning':
        return { label: 'À Parcourir', shortLabel: 'Survol', className: 'tier-worth-scanning' };
      default:
        return { label: 'Optionnel / Secondaire', shortLabel: 'Optionnel', className: 'tier-optional' };
    }
  }
  switch (tier) {
    case 'must_read':
      return { label: 'Must Read First', shortLabel: 'Must Read', className: 'tier-must-read' };
    case 'should_read':
      return { label: 'Important to Read', shortLabel: 'Important', className: 'tier-should-read' };
    case 'worth_scanning':
      return { label: 'Worth Scanning', shortLabel: 'Scan', className: 'tier-worth-scanning' };
    default:
      return { label: 'Optional / Low Priority', shortLabel: 'Optional', className: 'tier-optional' };
  }
}

export function verificationLabel(
  status: VerificationStatus,
  lang: Language,
): { label: string; className: string } {
  if (lang === 'fr') {
    switch (status) {
      case 'verified':
        return { label: 'Vérifié ✓', className: 'verify-verified' };
      case 'corroborated':
        return { label: 'Corroboré ✓', className: 'verify-corroborated' };
      case 'developing':
        return { label: 'En Cours', className: 'verify-developing' };
      case 'recycled':
        return { label: 'Recyclé ✗', className: 'verify-blocked' };
      default:
        return { label: 'Intox / Non Vérifié ✗', className: 'verify-blocked' };
    }
  }
  switch (status) {
    case 'verified':
      return { label: 'Verified ✓', className: 'verify-verified' };
    case 'corroborated':
      return { label: 'Corroborated ✓', className: 'verify-corroborated' };
    case 'developing':
      return { label: 'Developing', className: 'verify-developing' };
    case 'recycled':
      return { label: 'Recycled Slop ✗', className: 'verify-blocked' };
    default:
      return { label: 'Unverified / Fake ✗', className: 'verify-blocked' };
  }
}

export const UI_COPY = {
  en: {
    taglineFallback: 'Automated X Intelligence & AI Journalism Desk',
    staticArchive: '24/7 Cloud Edition',
    scrapingWriting: 'Newsroom Scraping & Writing...',
    botActive: '24/7 Bot Active',
    botPaused: '24/7 Scheduler Paused',
    scrapeNow: 'Scrape & Publish Now',
    publishing: 'Publishing...',
    newsroomSetup: 'Newsroom & Setup',
    searchPlaceholder: 'Search stories, AI labs...',
    frontPage: 'Front Page',
    ranked: 'Ranked',
    important: 'Important',
    saved: 'Saved',
    blockedSlop: 'Blocked Slop',
    rawWire: 'Raw X Wire',
    importantWire: 'Important Wire',
    breakingLead: 'Breaking Lead',
    importantLead: 'Important Lead',
    importantToday: 'Important Today',
    criticalBriefs: 'critical briefs',
    whyItMatters: 'Why It Matters',
    readFullReport: 'Read Full Report',
    minRead: 'min read',
    impact: 'Impact',
    postsAnalyzed: 'X posts analyzed',
    stories: 'stories',
    deskBriefKicker: 'The 60-Second Desk Brief',
    todaysThemes: "TODAY'S THEMES:",
    editorsNote: "Editor's Note:",
    priorityQueueKicker: 'AI Reading Order — Priority Queue',
    priorityQueueHeading: 'What You Should Go Through First Today',
    seeAllRanked: 'See All Ranked',
    aiPriorityNote: 'AI Priority Note:',
    allStoriesRanked: 'All Stories Ranked',
    of: 'of',
    mostToLeast: 'Most → Least Important',
    leastToMost: 'Least → Most Important',
    mostToLeastShort: 'Most → Least',
    leastToMostShort: 'Least → Most',
    allTiers: 'All Tiers',
    allCategories: 'All Categories',
    section: 'Section',
    reports: 'reports',
    report: 'report',
    importantDeskTitle: 'Important & Breaking Desk',
    importantDeskDesc:
      'The highest-impact AI breakthroughs, macro shifts, and major trending stories you cannot miss.',
    blockedTitle: 'Blocked by Fact-Check Gate',
    blockedDesc:
      'Stories rejected BEFORE publication after reverse internet search flagged them as recycled old slop or unverified/fake rumors.',
    noBlocked:
      'No stories were blocked in this edition — everything published passed reverse-search verification.',
    savedTitle: 'Saved Reports',
    noSaved: 'Click the bookmark icon on any article to save it to your reading list.',
    backToFront: 'Back to Front Page',
    read: 'Read',
    markRead: 'Mark Read',
    save: 'Save',
    savedBtn: 'Saved',
    rank: 'Rank',
    factCheckTitle: 'Reverse-Search Fact-Check',
    queryLabel: 'Query:',
    aiReadingPriority: 'AI Reading Priority',
    keyTakeaways: 'Key Takeaways',
    primarySources: 'Primary Source Posts on X',
    openOnX: 'Open on X',
    explainerKicker: 'Plain-English Breakdown & Visual Schematic',
    simpleContext: "What's Actually Happening (Simple Context)",
    realWorldAnalogy: 'Real-World Analogy',
    visualFlow: 'Visual Flow Schematic',
    jargonBuster: 'Jargon Buster',
    signalDesk: 'Signal Editorial Desk',
    synthesizedFrom: 'Synthesized from',
    xPost: 'X post',
    xPosts: 'X posts',
    rawWireTitle: 'Raw X Wire Audit Log',
    rawWireDesc:
      'Every post scraped from your X feed, its signal score, and whether the AI Desk included it in a published story.',
    filterWirePlaceholder: 'Filter raw wire...',
    includedOnly: 'Included in stories only',
    publishedInStory: 'Published in Story',
    loading: "Typesetting today's edition...",
    footerSub: 'Automated X-to-Journalism Publishing Platform',
    updated: 'Updated',
    todayLabel: 'today',
    daysAgo: 'd ago',
    focusMode: 'Focus Mode',
    exitFocus: 'Exit Focus',
    listen: 'Listen',
    stopAudio: 'Stop Audio',
    share: 'Share',
    linkCopied: 'Link copied!',
    prevStory: 'Prev',
    nextStory: 'Next',
    backToTop: 'Top',
    themeLabel: 'Theme',
    serifFont: 'Serif',
    sansFont: 'Sans',
    focusRead: 'Focus Read',
    showSources: 'Sources & Fact-Check',
    sectionsMenu: 'Sections',
    allCaughtUp: 'All priority briefs read!',
    editionReadTime: 'min full edition',
    deepDiveKicker: 'Deep Strategic Analysis',
    rootCauses: 'Root Causes — Why Now?',
    consequences: 'Consequences & Fallout',
    shortTerm: 'Short-Term (1–30 Days)',
    longTerm: 'Long-Term (6–24 Months)',
    marketRipples: 'Cross-Market & Industry Ripple Effects',
    dirBullish: 'Tailwind / Bullish',
    dirBearish: 'Pressure / Bearish',
    dirMixed: 'Mixed / Shifting',
    dirWatch: 'Watch Closely',
    keyQuestionsTitle: 'The Right Questions to Ask',
    whatToWatchTitle: 'What to Watch Next',
    playbackSpeed: 'Playback Speed',
    speedLabel: 'Speed',
    sleepTimer: 'Sleep Timer',
    sleepShort: 'Sleep',
    sleepOff: 'Off',
    sleepEndOfStory: 'End of Story',
    sleepEndShort: 'End',
    chaptersLabel: 'Audiobook Chapters',
    toggleRemainingTime: 'Click to toggle remaining time',
    nowListening: 'Now Listening',
    openPlayingStory: 'Open playing report',
    playAudiobook: 'Play Audiobook',
    pauseAudiobook: 'Pause Audio',
    verifiedReports: 'Verified',
    audiobooksReady: 'Audiobooks',
    leadFeature: 'Lead Feature',
  },
  fr: {
    taglineFallback: 'Veille X Automatisée & Rédaction Journalistique IA',
    staticArchive: 'Édition Cloud 24/7',
    scrapingWriting: 'Collecte & Rédaction en cours...',
    botActive: 'Bot 24/7 Actif',
    botPaused: 'Planificateur 24/7 en Pause',
    scrapeNow: 'Collecter & Publier',
    publishing: 'Publication...',
    newsroomSetup: 'Rédaction & Réglages',
    searchPlaceholder: 'Rechercher articles, labos IA...',
    frontPage: 'La Une',
    ranked: 'Classement',
    important: 'Important',
    saved: 'Favoris',
    blockedSlop: 'Intox Bloquées',
    rawWire: 'Fil X Brut',
    importantWire: 'Fil Prioritaire',
    breakingLead: 'Alerte Une',
    importantLead: 'À La Une',
    importantToday: "L'Essentiel du Jour",
    criticalBriefs: 'dossiers clés',
    whyItMatters: "Pourquoi C'est Important",
    readFullReport: "Lire l'Article Complet",
    minRead: 'min de lecture',
    impact: 'Impact',
    postsAnalyzed: 'posts X analysés',
    stories: 'articles',
    deskBriefKicker: 'Le Brief de la Rédaction en 60 Secondes',
    todaysThemes: 'THÈMES DU JOUR :',
    editorsNote: 'Note de la rédaction :',
    priorityQueueKicker: 'Ordre de Lecture IA — File Prioritaire',
    priorityQueueHeading: "Ce Qu'il Faut Lire En Premier Aujourd'hui",
    seeAllRanked: 'Tout Voir Classé',
    aiPriorityNote: 'Conseil IA :',
    allStoriesRanked: 'Tous les Articles Classés',
    of: 'sur',
    mostToLeast: 'Plus → Moins Important',
    leastToMost: 'Moins → Plus Important',
    mostToLeastShort: 'Plus → Moins',
    leastToMostShort: 'Moins → Plus',
    allTiers: 'Tous Niveaux',
    allCategories: 'Toutes Catégories',
    section: 'Rubrique',
    reports: 'articles',
    report: 'article',
    importantDeskTitle: 'Dossiers Importants & Urgents',
    importantDeskDesc:
      'Les avancées IA majeures, mouvements macroéconomiques et actualités incontournables du jour.',
    blockedTitle: 'Bloqué par le Fact-Checking',
    blockedDesc:
      'Histoires rejetées AVANT publication après recherche inversée (vieux contenu recyclé ou rumeur non vérifiée / intox).',
    noBlocked:
      "Aucun article bloqué dans cette édition — tout ce qui est publié a passé la vérification.",
    savedTitle: 'Articles Enregistrés',
    noSaved: "Cliquez sur l'icône marque-page d'un article pour le garder de côté.",
    backToFront: 'Retour à la Une',
    read: 'Lu',
    markRead: 'Marquer Lu',
    save: 'Enregistrer',
    savedBtn: 'Enregistré',
    rank: 'Rang',
    factCheckTitle: 'Fact-Check par Recherche Inversée',
    queryLabel: 'Requête :',
    aiReadingPriority: 'Priorité de Lecture IA',
    keyTakeaways: 'Points Clés à Retenir',
    primarySources: 'Posts Sources sur X',
    openOnX: 'Voir sur X',
    explainerKicker: 'Explication Simple & Schéma Visuel',
    simpleContext: 'Ce Qui Se Passe Vraiment (Sans Jargon)',
    realWorldAnalogy: 'Analogie du Quotidien',
    visualFlow: 'Schéma Visuel (Cause → Effet)',
    jargonBuster: 'Lexique Rapide',
    signalDesk: 'Rédaction Signal',
    synthesizedFrom: 'Synthétisé à partir de',
    xPost: 'post X',
    xPosts: 'posts X',
    rawWireTitle: 'Journal Brut du Fil X',
    rawWireDesc:
      "Chaque post collecté depuis X, son score de signal et s'il a été retenu dans un article publié.",
    filterWirePlaceholder: 'Filtrer le fil brut...',
    includedOnly: 'Retenus dans les articles uniquement',
    publishedInStory: "Publié dans l'Article",
    loading: "Mise en page de l'édition du jour...",
    footerSub: 'Journal Automatisé Propulsé par X & IA',
    updated: 'Mis à jour',
    todayLabel: "aujourd'hui",
    daysAgo: 'j',
    focusMode: 'Mode Focus',
    exitFocus: 'Quitter Focus',
    listen: 'Écouter',
    stopAudio: 'Arrêter',
    share: 'Partager',
    linkCopied: 'Lien copié !',
    prevStory: 'Préc.',
    nextStory: 'Suiv.',
    backToTop: 'Haut',
    themeLabel: 'Thème',
    serifFont: 'Sérif',
    sansFont: 'Sans',
    focusRead: 'Lecture Focus',
    showSources: 'Sources & Fact-Check',
    sectionsMenu: 'Rubriques',
    allCaughtUp: 'Tous les dossiers prioritaires lus !',
    editionReadTime: 'min édition complète',
    deepDiveKicker: 'Analyse Approfondie & Impacts',
    rootCauses: 'Causes Profondes — Pourquoi Maintenant ?',
    consequences: 'Conséquences & Retombées',
    shortTerm: 'Court Terme (1–30 Jours)',
    longTerm: 'Long Terme (6–24 Mois)',
    marketRipples: 'Effets Domino sur les Autres Marchés',
    dirBullish: 'Favorable / Haussier',
    dirBearish: 'Pression / Baissier',
    dirMixed: 'Mitigé / Recomposition',
    dirWatch: 'À Surveiller',
    keyQuestionsTitle: 'Les Bonnes Questions à Se Poser',
    whatToWatchTitle: 'Ce Qu’il Faut Surveiller Ensuite',
    playbackSpeed: 'Vitesse de Lecture',
    speedLabel: 'Vitesse',
    sleepTimer: 'Minuteur',
    sleepShort: 'Veille',
    sleepOff: 'Désactivé',
    sleepEndOfStory: "Fin de l'article",
    sleepEndShort: 'Fin',
    chaptersLabel: 'Chapitres Audio',
    toggleRemainingTime: 'Cliquer pour afficher le temps restant',
    nowListening: 'Lecture en Cours',
    openPlayingStory: "Ouvrir l'article en écoute",
    playAudiobook: 'Écouter le Livre Audio',
    pauseAudiobook: 'Pause Audio',
    verifiedReports: 'Vérifiés',
    audiobooksReady: 'Livres Audio',
    leadFeature: 'Grand Dossier',
  },
} as const;
