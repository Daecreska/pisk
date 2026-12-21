export type NavSection =
  | 'dashboard'
  | 'search-companies'
  | 'leads'
  | 'ai-recommendations'
  | 'competitor-analysis'
  | 'website-audit'
  | 'ai-analysis'
  | 'crm'
  | 'outreach'
  | 'automation'
  | 'search-history'
  | 'reports'
  | 'market-intelligence'
  | 'import'
  | 'integration-status'
  | 'settings';

export type WebsiteStatus =
  | 'not_verified'
  | 'verified_ok'
  | 'weak'
  | 'unreachable'
  | 'confirmed_absent';

export type ActivityStatus =
  | 'active'
  | 'likely_active'
  | 'not_verified'
  | 'possibly_inactive'
  | 'closed_confirmed'
  | 'inactive';

export type PriorityTier = 'A' | 'B' | 'C' | null;

export type AiProvider = 'auto' | 'gemini' | 'groq' | 'openrouter' | 'ollama';
export type ConcreteAiProvider = Exclude<AiProvider, 'auto'>;

export type SearchEngine =
  | 'geoleadscraper'
  | 'overpass_osm'
  | 'serper_maps'
  | 'foursquare';

export interface BusinessRecord {
  id: number;
  name: string;
  category: string;
  city: string;
  address: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  website_status: WebsiteStatus;
  activity_status: ActivityStatus;
  rating: number | null;
  reviews_count: number | null;
  source: string;
  source_date: string;
  audit_score: number | null;
  lead_score: number | null;
  need_score?: number | null;
  commercial_score?: number | null;
  activity_score?: number | null;
  contactability_score?: number | null;
  priority_tier?: PriorityTier;
  score_breakdown_json?: string | null;
  opening_hours?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  socials?: string | null;
  maps_url?: string | null;
  place_id?: string | null;
  country?: string | null;
  seller_type?: string | null;
  listing_type?: string | null;
  verification_status?: string | null;
  sources_count?: number;
  sources_list?: string | null;
  created_at: string;
  updated_at: string;
  crm_id?: number | null;
  crm_stage?: string | null;
  audits_count?: number;
  analyses_count?: number;
  has_online_booking?: number | null;
  has_contact_form?: number | null;
  has_viewport_meta?: number | null;
  has_meta_description?: number | null;
  is_https?: number | null;
  issues_json?: string | null;
  recommended_service?: string | null;
  recommended_offer?: string | null;
  ai_summary?: string | null;
}

export interface ScoreFactorDetail {
  factor: string;
  points: number;
  maxPoints: number;
  evidence: string;
}

export interface ScoreBreakdown {
  weights: {
    need: number;
    commercial: number;
    activity: number;
    contactability: number;
    priorityAMin: number;
    priorityBMin: number;
  };
  need: { score: number; max: number; factors: ScoreFactorDetail[] };
  commercial: { score: number; max: number; factors: ScoreFactorDetail[] };
  activity: { score: number; max: number; status: ActivityStatus; factors: ScoreFactorDetail[] };
  contactability: { score: number; max: number; factors: ScoreFactorDetail[] };
  totalScore: number;
  priorityTier: PriorityTier;
  calculatedAt: string;
}

export interface ContactRecord {
  id: number;
  business_id: number;
  type: 'phone' | 'email' | 'social' | 'messenger' | string;
  value: string;
  label: string | null;
  source: string;
  verified: number;
  created_at: string;
}

export interface CrmInteractionRecord {
  id: number;
  business_id: number;
  channel: string;
  direction: string;
  summary: string;
  outcome: string;
  created_at: string;
}

export interface WebsiteConceptRecord {
  id: number;
  business_id: number;
  provider: string;
  model: string;
  title: string;
  headline: string;
  value_proposition: string;
  sections_json: string;
  cta_text: string;
  html_preview: string;
  created_at: string;
}

export interface BusinessDetailsPayload {
  business: BusinessRecord;
  audits: WebsiteAuditRecord[];
  analyses: AiAnalysisRecord[];
  contacts: ContactRecord[];
  crm: CrmRecord | null;
  interactions: CrmInteractionRecord[];
  websiteConcepts: WebsiteConceptRecord[];
  scoreBreakdown: ScoreBreakdown | null;
}

export interface WebsiteBreakdownItem {
  status: WebsiteStatus;
  label: string;
  count: number;
  percentage: number;
  color: string;
}

export interface CategoryChartItem {
  category: string;
  companiesCount: number;
  avgAuditScore: number | null;
  avgLeadScore: number | null;
  weakOrAbsentCount: number;
}

export interface RecentAiAnalysisItem {
  id: number;
  business_id: number;
  business_name: string;
  category: string;
  provider: string;
  model: string;
  lead_score: number;
  summary: string;
  recommended_offer: string;
  analyzed_at: string;
}

export interface DashboardPayload {
  kpis: {
    totalCompanies: number;
    activeBusinesses: number;
    withoutWebsite: number;
    weakWebsites: number;
    avgLeadScore: number | null;
    analyzedCount: number;
    auditedCount: number;
    crmCount: number;
  };
  websiteBreakdown: WebsiteBreakdownItem[];
  categoryChart: CategoryChartItem[];
  recentAnalyses: RecentAiAnalysisItem[];
  recentBusinesses: BusinessRecord[];
}

export interface WebsiteAuditRecord {
  id: number;
  business_id: number;
  business_name?: string;
  category?: string;
  city?: string;
  website_status?: WebsiteStatus;
  url_checked: string;
  final_url?: string | null;
  reachable: number;
  http_status: number | null;
  response_time_ms: number | null;
  is_https: number;
  page_title: string | null;
  has_meta_description: number;
  has_viewport_meta: number;
  has_h1: number;
  has_contact_form?: number;
  has_phone_link?: number;
  has_email_link?: number;
  has_messengers?: number;
  has_online_booking?: number;
  booking_providers_json?: string;
  has_robots_txt?: number;
  has_sitemap_xml?: number;
  is_spa_shell?: number;
  copyright_year?: number | null;
  lighthouse_performance?: number | null;
  lighthouse_seo?: number | null;
  audit_score: number;
  is_weak: number;
  issues_json: string;
  error_message: string | null;
  checked_at: string;
}

export interface AiAnalysisRecord {
  id: number;
  business_id: number;
  business_name?: string;
  category?: string;
  city?: string;
  website?: string | null;
  website_status?: WebsiteStatus;
  audit_score?: number | null;
  priority_tier?: PriorityTier;
  provider: string;
  model: string;
  lead_score: number;
  summary: string;
  business_status_assessment?: string;
  website_assessment: string;
  problems_json?: string;
  opportunities_json: string;
  recommended_service?: string;
  recommended_offer: string;
  reasoning?: string;
  data_gaps_json: string;
  confidence_level?: string;
  confidence_note: string;
  analyzed_at: string;
}

export interface MultiFormatOffers {
  telegram_message: string;
  cold_email: string;
  tech_audit_summary: string;
  detailed_proposal: string;
}

export type CrmStage =
  | 'New'
  | 'Analyzed'
  | 'Ready to Contact'
  | 'Contacted'
  | 'Replied'
  | 'Negotiation'
  | 'Won'
  | 'Lost'
  | 'Archived';

export interface CrmRecord {
  id: number;
  business_id: number;
  business_name: string;
  category: string;
  city: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  website_status: WebsiteStatus;
  audit_score: number | null;
  lead_score: number | null;
  priority_tier?: PriorityTier;
  interactions_count?: number;
  stage: CrmStage;
  notes: string;
  offer_text: string;
  follow_up_date: string | null;
  updated_at: string;
}

export interface ReportRecord {
  id: number;
  title: string;
  report_type: string;
  total_companies: number;
  audited_count: number;
  analyzed_count: number;
  avg_lead_score: number;
  snapshot_json: string;
  created_at: string;
}

export interface ImportPreviewPayload {
  fileType: 'csv' | 'xlsx' | 'json';
  detectedColumns: string[];
  columnMapping: Record<string, string | undefined>;
  stats: {
    detected: number;
    valid: number;
    duplicates: number;
    errors: number;
  };
  rows: Array<{
    rowIndex: number;
    status: 'valid' | 'duplicate' | 'error';
    errorReason?: string;
    duplicateReason?: string;
    normalized: {
      name: string;
      category: string;
      city: string;
      address: string;
      phone: string | null;
      email: string | null;
      website: string | null;
      website_status: WebsiteStatus;
      activity_status: ActivityStatus;
      rating: number | null;
      reviews_count: number | null;
      source: string;
    };
  }>;
}

export interface ImportCommitPayload {
  detected: number;
  imported: number;
  skipped: number;
  duplicates: number;
  errors: number;
  queuedTasks?: number;
}

export interface SecretStatusItem {
  keyName: string;
  configured: boolean;
  masked: string;
  source: 'ui' | 'env' | 'none';
  updatedAt: string | null;
  unreadable?: boolean;
  error?: string;
}

export interface SettingsPayload {
  workspaceName: string;
  aiProvider: AiProvider;
  aiModels: Record<ConcreteAiProvider, string>;
  weakWebsiteThreshold: number;
  minAutoAiScore: number;
  aiRpmDelayMs: number;
  autoPipelineOnImport: boolean;
  autoAiOnImport?: boolean;
  maxAutoAiPerDay?: number;
  workerEnabled: boolean;
  scoringWeights: {
    need: number;
    commercial: number;
    activity: number;
    contactability: number;
    priorityAMin: number;
    priorityBMin: number;
  };
  geoleadscraperBackendUrl: string;
  geoleadscraperMcpPath: string;
  providers: {
    geminiConfigured: boolean;
    groqConfigured: boolean;
    openrouterConfigured: boolean;
    ollamaConfigured: boolean;
    ollamaBaseUrl: string;
  };
}

export type GeoPlatform = 'google_maps' | 'yandex_maps' | 'gis';

export type SearchJobStatus =
  | 'initializing'
  | 'connecting'
  | 'waiting_extension'
  | 'collecting'
  | 'enriching'
  | 'importing'
  | 'post_processing'
  | 'completed'
  | 'partially_completed'
  | 'failed'
  | 'cancelled_waiting';

export interface SearchJobRecord {
  id: number;
  batch_id: string;
  city: string;
  category: string;
  platform: GeoPlatform | string;
  query: string;
  requested_limit: number | null;
  external_job_id: string | null;
  transport: 'mcp' | 'http';
  status: SearchJobStatus;
  found_count: number;
  processed_count: number;
  imported_count: number;
  duplicate_count: number;
  error_count: number;
  options_json: string;
  post_process_summary: string | null;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
  updated_at: string;
}

export interface SavedPreset {
  id: number;
  kind: 'region' | 'category';
  label: string;
  created_at: string;
}

export interface ComponentStatus {
  id:
    | 'express_backend'
    | 'sqlite'
    | 'geoleadscraper_backend'
    | 'mcp_connection'
    | 'chrome'
    | 'geoleadscraper_extension';
  name: string;
  status: 'connected' | 'disconnected' | 'unknown';
  detail: string;
  checkedAt: string;
  instructions?: string;
}

export interface IntegrationStatusPayload {
  backendUrl: string;
  mcpServerPath: string;
  checkedAt: string;
  components: ComponentStatus[];
}

export interface AutomationTaskRecord {
  id: number;
  task_type: string;
  business_id: number | null;
  business_name?: string | null;
  status: 'pending' | 'running' | 'completed' | 'failed';
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  result_json: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface ScheduledJobRecord {
  id: number;
  name: string;
  engine: SearchEngine;
  city: string;
  categories_json: string;
  platform: GeoPlatform;
  limit_count: number;
  interval_minutes: number;
  enabled: number;
  last_run_at: string | null;
  next_run_at: string;
}

export interface ActivityLogRecord {
  id: number;
  level: string;
  module: string;
  message: string;
  details_json: string | null;
  created_at: string;
}

export interface AutomationStatusPayload {
  workerEnabled: boolean;
  counts: {
    pending: number;
    running: number;
    completed: number;
    failed: number;
  };
  tasks: AutomationTaskRecord[];
  schedules: ScheduledJobRecord[];
  logs: ActivityLogRecord[];
}

export interface CompetitorComparisonPayload {
  target: BusinessRecord;
  competitors: BusinessRecord[];
  benchmarks: {
    peerCount: number;
    avgRating: number | null;
    avgReviews: number | null;
    avgAuditScore: number | null;
    withWebsiteCount: number;
    withBookingCount: number;
  };
}

export interface EngineSourceAvailability {
  source: string;
  name: string;
  status: 'connected' | 'not_verified' | 'disconnected';
  mode: string;
  license: string;
  supportsProgress: boolean;
  supportsCancel: boolean;
  detail: string;
  limitations: string[];
  instructions?: string;
}

export interface EngineRuntimeDiagnostics {
  checkedAt: string;
  nodeVersion: string;
  python: {
    available: boolean;
    version: string | null;
    modules: {
      playwright: boolean;
      parser_2gis: boolean;
      avito_sdk: boolean;
      vk_api: boolean;
      chat_miner: boolean;
    };
  };
  chromium: {
    available: boolean;
    executablePath: string | null;
    estimatedFootprintNote: string;
  };
  secretsStatus: {
    googlePlacesConfigured: boolean;
    twoGisApiConfigured: boolean;
    yandexMapsApiConfigured: boolean;
    avitoApiConfigured: boolean;
    vkTokenConfigured: boolean;
    geminiConfigured: boolean;
    groqConfigured: boolean;
  };
  geoleadscraper: {
    backendUrl: string;
    backendReachable: boolean;
    mcpScriptPresent: boolean;
  };
}

export interface EngineBatchRecord {
  batch_id: string;
  countries_json: string;
  cities_json: string;
  categories_json: string;
  sources_json: string;
  per_source_limit: number;
  total_limit: number | null;
  max_concurrency: number;
  status: string;
  total_jobs: number;
  completed_jobs: number;
  failed_jobs: number;
  found_count: number;
  imported_count: number;
  duplicate_count: number;
  error_count: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  updated_at: string;
}

export interface EngineJobRecord {
  id: number;
  batch_id: string;
  source: string;
  country: string;
  city: string;
  category: string;
  query: string;
  requested_limit: number;
  status: string;
  supports_cancel: number;
  supports_progress: number;
  progress_current: number | null;
  progress_total: number | null;
  found_count: number;
  imported_count: number;
  duplicate_count: number;
  error_count: number;
  duration_ms: number | null;
  post_process_summary: string | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
  updated_at: string;
}

