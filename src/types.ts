/** Shared, client-safe types for the HVAC lead-gen site. No server imports. */

export type ServiceItem = { title: string; blurb: string };
export type TrustItem = { label: string };
export type Testimonial = { quote: string; name: string; city: string };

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
