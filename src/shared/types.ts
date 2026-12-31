export type ScraperMode = 'primary' | 'playwright' | 'apify' | 'both';

export type AIProviderMode =
  | 'auto'
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'ollama'
  | 'heuristic';

export type UrgencyLevel = 'breaking' | 'high' | 'standard' | 'digest';

export type PriorityTier = 'must_read' | 'should_read' | 'worth_scanning' | 'optional';

export type VerificationStatus =
  | 'verified'
  | 'corroborated'
  | 'developing'
  | 'recycled'
  | 'fake_or_unverified';

export type StoryScope = 'national' | 'international';

export interface VerificationSource {
  title: string;
  outlet: string;
  url: string;
  publishedAt: string | null;
  ageDays: number | null;
  engine: 'google_news' | 'bing_news' | 'primary_url';
}

export interface BeatPresets {
  franceNational: boolean;
  policyLaws: boolean;
  economics: boolean;
  geopolitics: boolean;
  ai: boolean;
  internetCulture: boolean;
}

export interface CategoryDefinition {
  id: string;
  name: string;
  description: string;
  accent: string;
}

export const DEFAULT_CATEGORIES: CategoryDefinition[] = [
  {
    id: 'Law, Policy & Regulation',
    name: 'Law, Policy & Regulation',
    description: 'Quietly passed laws, Jan 1 effective-date bills, executive decrees, taxes, regulation & court rulings',
    accent: '#991b1b',
  },
  {
    id: 'Economics & Markets',
    name: 'Economics & Markets',
    description: 'Macroeconomics, bond yields, central banks, tariffs, equities, currencies, commodities & funding',
    accent: '#b45309',
  },
  {
    id: 'Geopolitics & World',
    name: 'Geopolitics & World',
    description: 'Country-level political shifts, conflicts, sanctions, diplomacy, OSINT, elections & energy',
    accent: '#0369a1',
  },
  {
    id: 'AI Industry',
    name: 'AI Industry',
    description: 'Frontier models, AI labs, autonomous agents, chips, export controls & infrastructure',
    accent: '#1d4ed8',
  },
  {
    id: 'Research & Engineering',
    name: 'Research & Engineering',
    description: 'Papers, open-weight releases, benchmarks, coding & systems',
    accent: '#0f766e',
  },
];

export interface RawTweet {
  id: string;
  authorHandle: string;
  authorName: string;
  authorAvatar?: string;
  authorVerified: boolean;
  authorFollowers?: number;
  text: string;
  url: string;
  postedAt: string;
  scrapedAt: string;
  likes: number;
  reposts: number;
  replies: number;
  quotes: number;
  bookmarks: number;
  views: number;
  mediaUrls: string[];
  externalUrls: string[];
  quotedAuthor?: string;
  quotedText?: string;
  isReply: boolean;
  isRepost: boolean;
  source: 'playwright' | 'apify' | 'primary_feed' | 'demo';
  sourceChannel: string;
  preScore: number;
  usedInStoryId?: string | null;
  filterNote?: string | null;
}

export interface SchematicStep {
  label: string;
  detail: string;
}

export interface JargonTerm {
  term: string;
  meaning: string;
}

export interface StoryExplainer {
  simpleExplanation: string;
  analogy: string;
  schematicSteps: SchematicStep[];
  jargonBuster: JargonTerm[];
}

export interface MarketImpactItem {
  market: string;
  direction: 'bullish' | 'bearish' | 'mixed' | 'watch';
  impact: string;
}

export interface AnalystQuestion {
  question: string;
  analysis: string;
}

export interface MarketSeriesPoint {
  date: string;
  value: number;
}

export interface MarketIndicator {
  symbol: string;
  label: string;
  unit: string;
  category: 'rates' | 'equity' | 'commodity' | 'fx' | 'crypto' | 'volatility';
  tvSymbol: string;
  price: number;
  change1dPct: number;
  change5dPct: number;
  change1mPct: number;
  high3m: number;
  low3m: number;
  updatedAt: string;
  points: MarketSeriesPoint[];
}

export interface StoryChart {
  symbol: string;
  title: string;
  unit: string;
  tvSymbol?: string;
  interpretation: string;
  keyLevelNote?: string;
  latestValue: number;
  change1dPct?: number;
  change1mPct?: number;
  points: MarketSeriesPoint[];
}

export interface TimelineMilestone {
  date: string;
  event: string;
}

export interface PolicyDiffRow {
  dimension: string;
  before: string;
  after: string;
  effectiveDate?: string;
  whoIsAffected?: string;
}

export interface ActionStep {
  horizon: 'immediate' | 'this_week' | 'this_month' | 'watch';
  type: 'market' | 'legal_tax' | 'strategy' | 'monitor';
  action: string;
  trigger?: string;
  tickers?: string[];
}

export interface StoryDeepAnalysis {
  rootCauses: string[];
  shortTermConsequences: string;
  longTermConsequences: string;
  marketImpacts: MarketImpactItem[];
  keyQuestions: AnalystQuestion[];
  whatToWatch: string[];
  historicalTimeline?: TimelineMilestone[];
  historicalParallel?: string;
  policyDiff?: PolicyDiffRow[];
  localImpact?: string;
  chart?: StoryChart;
  actionPlaybook?: ActionStep[];
}

export interface StoryTranslation {
  headline: string;
  dek: string;
  summary: string;
  bodyParagraphs: string[];
  whyItMatters: string;
  keyPoints: string[];
  priorityReason: string;
  verificationSummary: string;
  explainer?: StoryExplainer;
  deepAnalysis?: StoryDeepAnalysis;
}

export interface EditionTranslation {
  title: string;
  executiveBrief: string;
  topThemes: string[];
  editorialNote: string;
}

export interface AudioChapter {
  title: string;
  startSec: number;
}

export interface Story {
  id: string;
  editionDate: string;
  slug: string;
  headline: string;
  dek: string;
  summary: string;
  bodyParagraphs: string[];
  whyItMatters: string;
  keyPoints: string[];
  explainer?: StoryExplainer;
  deepAnalysis?: StoryDeepAnalysis;
  category: string;
  scope?: StoryScope;
  isImportant: boolean;
  importanceScore: number;
  readingRank: number;
  priorityTier: PriorityTier;
  priorityReason: string;
  urgency: UrgencyLevel;
  tags: string[];
  readTimeMinutes: number;
  sourceTweetIds: string[];
  sources?: RawTweet[];
  verificationStatus: VerificationStatus;
  verificationConfidence: number;
  verificationSummary: string;
  verificationQuery: string;
  verificationSources: VerificationSource[];
  isPublished: boolean;
  translations?: { fr?: StoryTranslation };
  audioUrlEn?: string;
  audioUrlFr?: string;
  audioDurationSec?: number;
  audioChaptersEn?: AudioChapter[];
  audioChaptersFr?: AudioChapter[];
  bookmarked: boolean;
  isRead: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Edition {
  date: string; // YYYY-MM-DD
  editionNumber: number;
  title: string;
  executiveBrief: string;
  topThemes: string[];
  editorialNote: string;
  isDemo: boolean;
  storyCount: number;
  importantCount: number;
  tweetCount: number;
  aiProviderUsed: string;
  marketPulse?: MarketIndicator[];
  translations?: { fr?: EditionTranslation };
  audioUrlEn?: string;
  audioUrlFr?: string;
  audioDurationSec?: number;
  createdAt: string;
  updatedAt: string;
}

export interface EditionWithStories extends Edition {
  stories: Story[];
  rejectedStories?: Story[];
}

export interface ScrapeRun {
  id: number;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | 'completed' | 'failed';
  trigger: 'manual' | 'scheduled' | 'cli';
  scraperMode: ScraperMode;
  tweetsFetched: number;
  newTweets: number;
  storiesGenerated: number;
  aiProvider: string;
  estimatedCostUsd: number;
  errorMessage: string | null;
  logs: string[];
}

export interface BotSettings {
  publicationName: string;
  publicationTagline: string;
  scraperMode: ScraperMode;
  playwrightHeadless: boolean;
  playwrightTabs: ('following' | 'for_you')[];
  playwrightMaxTweets: number;
  playwrightScrollRounds: number;
  playwrightListUrls: string[];
  apifyActorId: string;
  apifyMaxItems: number;
  apifyMyHandle: string;
  apifyPersonalOnly: boolean;
  apifyUrls: string[];
  apifySearchTerms: string[];
  beatPresets: BeatPresets;
  homeCountry: string;
  enablePrimaryFeeds: boolean;
  enableMarketData: boolean;
  filterDistractionNoise: boolean;
  enableFactCheckGate: boolean;
  strictFactCheck: boolean;
  schedulerEnabled: boolean;
  scrapeCron: string;
  autoExportStatic: boolean;
  aiProvider: AIProviderMode;
  geminiModel: string;
  openaiModel: string;
  openaiBaseUrl: string;
  anthropicModel: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  editorialFocus: string;
  categories: CategoryDefinition[];
  lookbackHours: number;
}

export interface CredentialsStatus {
  hasApifyToken: boolean;
  hasGeminiKey: boolean;
  hasOpenaiKey: boolean;
  hasAnthropicKey: boolean;
  playwrightSessionExists: boolean;
  activeResolvedProvider: string;
}

export interface ApifyCostEstimate {
  actorId: string;
  pricePerStartUsd: number;
  pricePerRowUsd: number;
  effectiveMaxItems: number;
  runsPerDay: number;
  costPerRunUsd: number;
  dailyCostUsd: number;
  monthlyCostUsd: number;
  fitsInFreeTier: boolean;
  freeTierCreditUsd: number;
}

export interface PipelineProgressEvent {
  runId: number;
  stage:
    | 'starting'
    | 'scraping'
    | 'storing'
    | 'filtering'
    | 'writing'
    | 'publishing'
    | 'completed'
    | 'failed';
  message: string;
  timestamp: string;
  progress?: number;
}

export interface StaticBundle {
  exportedAt: string;
  publicationName: string;
  publicationTagline: string;
  categories: CategoryDefinition[];
  editions: EditionWithStories[];
  tweets: RawTweet[];
}
