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
