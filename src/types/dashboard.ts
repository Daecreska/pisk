export type NavSection =
  | 'dashboard'
  | 'search-companies'
  | 'leads'
  | 'website-audit'
  | 'ai-analysis'
  | 'crm'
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

export type ActivityStatus = 'active' | 'inactive' | 'not_verified';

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
  opening_hours?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  socials?: string | null;
  maps_url?: string | null;
  place_id?: string | null;
  country?: string | null;
  description?: string | null;
  seller_type?: string | null;
  listing_type?: string | null;
  discovered_at?: string | null;
  last_seen_at?: string | null;
  verification_status?: string | null;
  field_provenance_json?: string | null;
  created_at: string;
  updated_at: string;
  crm_id?: number | null;
  crm_stage?: string | null;
  audits_count?: number;
  analyses_count?: number;
  sources_count?: number;
  sources_list?: string | null;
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
  reachable: number;
  http_status: number | null;
  response_time_ms: number | null;
  is_https: number;
  page_title: string | null;
  has_meta_description: number;
  has_viewport_meta: number;
  has_h1: number;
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
  provider: string;
  model: string;
  lead_score: number;
  summary: string;
  website_assessment: string;
  opportunities_json: string;
  recommended_offer: string;
  data_gaps_json: string;
  confidence_note: string;
  analyzed_at: string;
}

export type CrmStage = 'New' | 'Qualified' | 'Offer Sent' | 'In Discussion' | 'Won' | 'Lost';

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
}

export interface SettingsPayload {
  workspaceName: string;
  aiProvider: 'gemini' | 'groq';
  weakWebsiteThreshold: number;
  geoleadscraperBackendUrl: string;
  geoleadscraperMcpPath: string;
  providers: {
    geminiConfigured: boolean;
    groqConfigured: boolean;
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
  platform: GeoPlatform;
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

export type SourceId =
  | 'openstreetmap'
  | 'google_maps'
  | '2gis'
  | 'yandex_maps'
  | 'avito'
  | 'vk'
  | 'chat_import';

export interface EngineSourceAvailability {
  source: SourceId;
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

export interface SearchBatchRecord {
  id: number;
  batch_id: string;
  countries_json: string;
  cities_json: string;
  categories_json: string;
  sources_json: string;
  per_source_limit: number;
  total_limit: number | null;
  max_concurrency: number;
  options_json: string;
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

export interface EngineSourceJobRecord {
  id: number;
  batch_id: string;
  source: SourceId;
  country: string;
  city: string;
  category: string;
  query: string;
  requested_limit: number;
  status: string;
  progress_current: number | null;
  progress_total: number | null;
  supports_cancel: number;
  supports_progress: number;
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

export interface BusinessSourceRecord {
  id: number;
  business_id: number;
  source: string;
  source_record_id: string | null;
  source_url: string | null;
  seller_type: string | null;
  listing_type: string | null;
  verification_status: string;
  discovered_at: string;
  last_seen_at: string;
}

export interface ChatArchivePreviewPayload {
  platform: string;
  totalMessages: number;
  uniqueSenders: number;
  leads: Array<{
    name: string;
    phone: string | null;
    email: string | null;
    website: string | null;
    description: string | null;
    review_count: number | null;
  }>;
}

