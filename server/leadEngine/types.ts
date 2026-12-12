export type SourceId =
  | 'openstreetmap'
  | 'google_maps'
  | '2gis'
  | 'yandex_maps'
  | 'avito'
  | 'vk'
  | 'chat_import';

export type SellerType =
  | 'Business Listing'
  | 'Business Seller'
  | 'Service Provider'
  | 'Store'
  | 'Unknown Seller Type';

export type VerificationStatus = 'verified' | 'unverified' | 'not_verified';

export interface LeadRecord {
  id?: number;
  source: SourceId;
  source_record_id: string | null;
  source_url: string | null;
  name: string;
  business_type: string | null;
  description: string | null;
  country: string | null;
  city: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  social_links: string[];
  rating: number | null;
  review_count: number | null;
  opening_hours: string | null;
  seller_type: SellerType | null;
  listing_type: string | null;
  discovered_at: string;
  last_seen_at: string;
  verification_status: VerificationStatus;
  field_provenance: Record<string, string>;
}

export type AdapterStatus = 'connected' | 'not_verified' | 'disconnected';

export interface AdapterAvailability {
  source: SourceId;
  name: string;
  status: AdapterStatus;
  mode: string;
  license: string;
  supportsProgress: boolean;
  supportsCancel: boolean;
  detail: string;
  limitations: string[];
  instructions?: string;
}

export interface AdapterProgress {
  phase: string;
  current: number | null;
  total: number | null;
  indeterminate: boolean;
}

export interface AdapterSearchContext {
  jobId: number;
  country: string;
  city: string;
  category: string;
  query: string;
  limit: number;
  signal: AbortSignal;
  onLog: (msg: string) => void;
  onProgress: (progress: AdapterProgress) => void;
}

export interface SourceAdapter {
  readonly sourceId: SourceId;
  readonly displayName: string;
  readonly license: string;
  readonly supportsProgress: boolean;
  readonly supportsCancel: boolean;
  initialize(): Promise<void>;
  checkAvailability(): Promise<AdapterAvailability>;
  startSearch(ctx: AdapterSearchContext): Promise<LeadRecord[]>;
  getProgress(jobId: number): AdapterProgress | null;
  getResults(jobId: number): LeadRecord[];
  cancelSearch(jobId: number): Promise<boolean>;
  getErrors(jobId: number): string[];
}

export type BatchOptions = {
  enrichMissingContacts: boolean;
  runWebsiteAudit: boolean;
  runAiAnalysis: boolean;
  updateLeadScores: boolean;
};

export type SourceJobStatus =
  | 'queued'
  | 'initializing'
  | 'connecting'
  | 'collecting'
  | 'importing'
  | 'post_processing'
  | 'completed'
  | 'partially_completed'
  | 'paused'
  | 'cancelled'
  | 'interrupted'
  | 'failed';
