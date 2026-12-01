/** Shared, client-safe types for the HVAC lead-gen site. No server imports. */

export type ServiceItem = { title: string; blurb: string };
export type TrustItem = { label: string };
export type Testimonial = { quote: string; name: string; city: string };

/** Optional photo media for a business (from `businesses.media` jsonb). */
export type MediaConfig = {
  /** Hero background image URL; null keeps the standard gradient hero. */
  hero?: string | null;
  /** Recent-jobs gallery image URLs; empty keeps the gallery section off. */
  gallery: string[];
  /** Photo shown beside the about copy; null keeps the about section text-only. */
  about?: string | null;
};

export type FaqEntry = { q: string; a: string };

/** Free-form page content for a business (from `businesses.content` jsonb). */
export type ContentConfig = {
  /** About body; paragraphs separated by a blank line. Null keeps no about section. */
  about?: string | null;
  faq: FaqEntry[];
  /** CTA copy overrides. */
  cta?: { primary?: string | null };
  /** Footer line; null falls back to the tagline. */
  footerText?: string | null;
  /** Extra per-service detail blurb, keyed by service title. */
  serviceDetails: Record<string, string>;
};

/**
 * Everything the homepage renders: the public config plus the optional
 * logo/media/content fields. Absent fields (null/empty) must render today's
 * layout exactly, so the master template's own page never changes by default.
 */
export type SiteConfig = PublicConfig & {
  logoUrl: string | null;
  media: MediaConfig;
  content: ContentConfig;
  templateVersion: string;
  status: string;
};

/** The public business config, shaped like the Express app's /api/config response. */
export type PublicConfig = {
  name: string;
  shortName: string | null;
  tagline: string | null;
  hero: { headline: string; subhead: string };
  phoneDisplay: string;
  phoneHref: string;
  email: string;
  serviceAreas: string[];
  services: ServiceItem[];
  trust: TrustItem[];
  testimonials: Testimonial[];
  colors: { primary?: string; accent?: string };
  demoMode: boolean;
  testimonialsAreSamples: boolean;
};

export const LEAD_STATUSES = ["New", "Contacted", "Scheduled", "Completed"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** A lead as the admin dashboard sees it (timestamps as strings). */
export type LeadDTO = {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  service: string;
  status: LeadStatus;
  created_at: string;
  updated_at: string;
};

// ---- Internal customer management (Phase 2) --------------------------------
// These types cross the server→client boundary for the /internal dashboard.
// They deliberately carry NO credentials (no admin user, no password hash) and
// no leads — a customer's leads live in their own dashboard, gated separately.

/** The customer project pipeline, in order. */
export const PROJECT_STATUSES = [
  "Lead",
  "Configuring",
  "In Review",
  "Delivered",
  "Live",
  "Maintenance",
  "Archived",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const SETUP_FEE_STATUSES = ["Unpaid", "Invoiced", "Paid"] as const;
export type SetupFeeStatus = (typeof SETUP_FEE_STATUSES)[number];

export const MAINTENANCE_STATUSES = ["None", "Active", "Paused", "Cancelled"] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];

/**
 * The support plan a customer is on, stored as the `maintenance_plans.code`
 * ('basic'|'standard'|'premium') or 'none' / 'custom'. The plan's price and
 * written scope live in the `maintenance_plans` table;
 * `maintenance_amount` stays the per-customer override.
 */
export const PLAN_CODES = ["none", "basic", "standard", "premium", "custom"] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export const PLAN_LABELS: Record<PlanCode, string> = {
  none: "None",
  basic: "Basic",
  standard: "Standard",
  premium: "Premium",
  custom: "Custom",
};

/** Status of one billable extra ($49–$199 ladder). 'Void' items are excluded from totals. */
export const BILLABLE_STATUSES = ["Quoted", "Approved", "Invoiced", "Paid", "Void"] as const;
export type BillableStatus = (typeof BILLABLE_STATUSES)[number];

/** The public, editable identity fields of a customer's `businesses` row. */
export type CustomerBusinessInfo = {
  id: string;
  slug: string;
  name: string;
  short_name: string | null;
  tagline: string | null;
  hero_headline: string | null;
  hero_subhead: string | null;
  phone_display: string | null;
  phone_href: string | null;
  email: string | null;
  demo_mode: boolean;
  status: string | null;
};

/**
 * One customer project as the /internal dashboard sees it. Amounts are integer
 * cents ($499 → 49900). Timestamps are ISO strings. The two revenue figures
 * are kept apart by design: `maintenance_amount` is the recurring
 * Monthly Maintenance & Support fee, while `extra_work_total` /
 * `extra_work_count` summarise one-off billable work ('Void' items excluded)
 * so recurring revenue is never inflated by one-off jobs.
 */
export type CustomerDTO = {
  id: string;
  business_id: string;
  company: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  project_status: ProjectStatus;
  setup_fee_status: SetupFeeStatus;
  setup_fee_amount: number;
  maintenance_plan: PlanCode;
  maintenance_status: MaintenanceStatus;
  maintenance_amount: number;
  extra_work_total: number;
  extra_work_count: number;
  maintenance_started_at: string | null;
  delivered_at: string | null;
  notes: string;
  business: CustomerBusinessInfo;
  created_at: string;
  updated_at: string;
};

/** One service level from the `maintenance_plans` table (owner-editable copy). */
export type MaintenancePlanDTO = {
  code: string;
  name: string;
  monthly_amount_cents: number;
  bullets: string[];
  sort_order: number;
  active: boolean;
  updated_at: string;
};

/** The editable service-rules block shown with the plans. */
export type ServiceRulesDTO = {
  rules: string[];
  updated_at: string;
};

/** One billable extra ($49–$199 ladder), tracked separately from the monthly fee. */
export type BillableWorkDTO = {
  id: string;
  customer_id: string;
  description: string;
  amount: number;
  status: BillableStatus;
  performed_on: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
};

/** The public site config of a customer's business, for the inline preview. */
export type CustomerPreview = {
  company: string;
  siteConfig: SiteConfig;
};
