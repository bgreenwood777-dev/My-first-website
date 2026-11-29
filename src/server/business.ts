/**
 * Server-only business + lead storage for the HVAC lead-gen site.
 *
 * Every query is scoped to one business row resolved through `getBusiness()`,
 * so a second business is a row in `businesses`, not a code change.
 *
 * Schema and seeding are idempotent and run lazily on first use, so the same
 * code serves the preview and the published site without a migration step.
 * Never print DATABASE_URL or ADMIN_PASSWORD here.
 */
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

import { sql } from "~/db";
import type {
  ContentConfig,
  LeadDTO,
  LeadStatus,
  MediaConfig,
  PublicConfig,
  SiteConfig,
} from "~/types";

/**
 * The business slug this deployment serves comes from the `BUSINESS_SLUG`
 * environment variable, defaulting to the master template ("summit"). Read at
 * call time so a runtime env change applies without a rebuild; a deployment
 * that sets it still serves exactly one business — a customer copy is created
 * with `duplicateBusiness()` (or the Phase 3 export seed), never auto-seeded.
 */
export const DEFAULT_BUSINESS_SLUG = "summit";

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;

export function isBusinessSlug(value: string): boolean {
  return SLUG_PATTERN.test(value);
}

export function getBusinessSlug(): string {
  const raw = (process.env.BUSINESS_SLUG ?? "").trim().toLowerCase();
  if (raw === "") return DEFAULT_BUSINESS_SLUG;
  if (!SLUG_PATTERN.test(raw)) {
    console.error(
      `BUSINESS_SLUG "${raw}" is not a valid slug — falling back to "${DEFAULT_BUSINESS_SLUG}".`
    );
    return DEFAULT_BUSINESS_SLUG;
  }
  return raw;
}

/** Columns of `businesses` this app reads. */
export type BusinessRow = {
  id: number;
  slug: string;
  name: string;
  short_name: string | null;
  tagline: string | null;
  hero_headline: string | null;
  hero_subhead: string | null;
  phone_display: string | null;
  phone_href: string | null;
  email: string | null;
  service_areas: unknown;
  services: unknown;
  trust: unknown;
  testimonials: unknown;
  colors: unknown;
  demo_mode: boolean;
  testimonials_are_samples: boolean;
  admin_user: string;
  admin_password_hash: string | null;
  logo_url: string | null;
  media: unknown;
  content: unknown;
  template_version: string | null;
  status: string | null;
};

// ---- Password hashing (scrypt, salt stored with the hash) ----------------

const SCRYPT_KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(stored: string | null, password: string): boolean {
  if (!stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  try {
    const salt = Buffer.from(parts[1], "hex");
    const expected = Buffer.from(parts[2], "hex");
    const actual = scryptSync(password, salt, expected.length);
    return timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

// ---- Idempotent schema + seed --------------------------------------------

let readyPromise: Promise<void> | null = null;

/** Creates the schema and seeds the demo business exactly once per process. */
export function ensureReady(): Promise<void> {
  readyPromise ??= init().catch((err) => {
    readyPromise = null; // allow a retry on the next request
    throw err;
  });
  return readyPromise;
}

async function init(): Promise<void> {
  const s = sql();
  await s`create table if not exists businesses (
    id serial primary key,
    slug text unique not null,
    name text not null,
    short_name text,
    tagline text,
    hero_headline text,
    hero_subhead text,
    phone_display text,
    phone_href text,
    email text,
    service_areas jsonb not null default '[]',
    services jsonb not null default '[]',
    trust jsonb not null default '[]',
    testimonials jsonb not null default '[]',
    colors jsonb not null default '{}',
    demo_mode boolean not null default true,
    testimonials_are_samples boolean not null default true,
    admin_user text not null default 'admin',
    admin_password_hash text,
    logo_url text,
    media jsonb not null default '{}',
    content jsonb not null default '{}',
    template_version text not null default 'v1',
    status text not null default 'demo'
      check (status in ('demo','draft','live','archived')),
    created_at timestamptz not null default now()
  )`;
  await s`create table if not exists leads (
    id uuid primary key default gen_random_uuid(),
    business_id int not null references businesses(id) on delete cascade,
    name text not null,
    phone text not null,
    email text not null,
    address text not null,
    service text not null,
    status text not null default 'New'
      check (status in ('New','Contacted','Scheduled','Completed')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`;
  await s`create index if not exists leads_business_created_idx
    on leads (business_id, created_at desc)`;

  // Additive migration for databases created before Phase 1: every addition is
  // nullable or carries a default, so existing rows (and their leads) keep
  // their stored values byte-for-byte.
  await s`alter table businesses add column if not exists logo_url text`;
  await s`alter table businesses add column if not exists media jsonb not null default '{}'`;
  await s`alter table businesses add column if not exists content jsonb not null default '{}'`;
  await s`alter table businesses add column if not exists template_version text not null default 'v1'`;
  await s`alter table businesses add column if not exists status text not null default 'demo'`;
  await s`do $$ begin
    if not exists (select 1 from pg_constraint where conname = 'businesses_status_check') then
      alter table businesses add constraint businesses_status_check
        check (status in ('demo','draft','live','archived'));
    end if;
  end $$`;

  // Seed the master template demo business once (insert only if the slug is
  // absent, and only for the default slug — other slugs arrive through
  // duplicateBusiness() or an export seed, never by cloning Summit's config).
  const existing = (await s`
    select id, admin_password_hash from businesses where slug = ${getBusinessSlug()}`) as {
    id: number;
    admin_password_hash: string | null;
  }[];
  if (existing.length === 0 && getBusinessSlug() === DEFAULT_BUSINESS_SLUG) {
    const seed = seedBusinessValues();
    await s`insert into businesses
        (slug, name, short_name, tagline, hero_headline, hero_subhead,
         phone_display, phone_href, email, service_areas, services, trust,
         testimonials, colors, demo_mode, testimonials_are_samples,
         admin_user, admin_password_hash)
      values (${seed.slug}, ${seed.name}, ${seed.short_name}, ${seed.tagline},
        ${seed.hero_headline}, ${seed.hero_subhead},
        ${seed.phone_display}, ${seed.phone_href}, ${seed.email},
        ${JSON.stringify(seed.service_areas)}::jsonb,
        ${JSON.stringify(seed.services)}::jsonb,
        ${JSON.stringify(seed.trust)}::jsonb,
        ${JSON.stringify(seed.testimonials)}::jsonb,
        ${JSON.stringify(seed.colors)}::jsonb,
        ${seed.demo_mode}, ${seed.testimonials_are_samples},
        ${seed.admin_user}, ${seed.admin_password_hash})
      on conflict (slug) do nothing`;
  } else if (existing.length === 1) {
    // Keep the stored hash in step with the current ADMIN_PASSWORD secret so
    // rotating the secret doesn't lock the dashboard. Never touch anything else.
    const row = existing[0];
    const password = process.env.ADMIN_PASSWORD ?? "";
    if (!verifyPassword(row.admin_password_hash, password)) {
      await s`update businesses set admin_password_hash = ${hashPassword(password)}
        where id = ${row.id}`;
    }
  }
}

/** Seed values, verbatim from the Express app's config/business.json. */
function seedBusinessValues() {
  return {
    slug: getBusinessSlug(),
    name: "Summit Heating & Air",
    short_name: "Summit",
    tagline: "Honest work, warm homes, cool summers.",
    hero_headline: "Heating & Air Comfort, Done Right the First Time",
    hero_subhead:
      "Licensed HVAC technicians serving the metro area with upfront pricing, same-day appointments, and a 100% satisfaction guarantee.",
    phone_display: "(555) 013-7200",
    phone_href: "tel:+15550137200",
    email: "hello@summitheating.example",
    service_areas: ["Denver Metro", "Boulder", "Lakewood", "Arvada", "Aurora", "Westminster"],
    services: [
      {
        title: "AC Repair",
        blurb:
          "Fast, honest fixes for any make or model — most cooling problems solved on the first visit.",
      },
      {
        title: "Heating Repair",
        blurb: "Furnace and heat pump repairs with upfront pricing and a workmanship guarantee.",
      },
      {
        title: "Installation",
        blurb: "High-efficiency systems sized right for your home, installed cleanly and to code.",
      },
      {
        title: "Maintenance",
        blurb: "Seasonal tune-ups that lower energy bills and prevent mid-season breakdowns.",
      },
      {
        title: "Emergency Service",
        blurb:
          "No heat or no cooling? We answer live and dispatch priority service, day or night.",
      },
    ],
    trust: [
      { label: "Licensed & Insured" },
      { label: "Upfront, Flat-Rate Pricing" },
      { label: "Background-Checked Technicians" },
      { label: "100% Satisfaction Guarantee" },
    ],
    testimonials: [
      {
        quote:
          "Technician arrived on time, explained everything in plain English, and the final price matched the quote exactly. The house has never cooled faster.",
        name: "Dana R.",
        city: "Lakewood",
      },
      {
        quote:
          "Furnace quit on the coldest night of the year. Summit picked up on the first ring and had heat back before bedtime.",
        name: "Marcus T.",
        city: "Arvada",
      },
      {
        quote:
          "Smooth installation start to finish — tidy crew, a clear walkthrough of the new thermostat, and our energy bill dropped the very first month.",
        name: "Priya S.",
        city: "Denver",
      },
    ],
    colors: { primary: "#0f4c81", accent: "#f59e0b" },
    demo_mode: true,
    testimonials_are_samples: true,
    admin_user: "admin",
    admin_password_hash: hashPassword(process.env.ADMIN_PASSWORD ?? ""),
  };
}

// ---- Business resolution + config ----------------------------------------

/** The one business this deployment serves, with schema/seed ensured. */
export async function getBusiness(): Promise<BusinessRow> {
  await ensureReady();
  const slug = getBusinessSlug();
  const rows = (await sql()`select * from businesses where slug = ${slug}`) as BusinessRow[];
  if (rows.length === 0) {
    throw new Error(
      `Business "${slug}" is not seeded. Seed it with duplicateBusiness() or the export seed — the master template auto-seeds only "${DEFAULT_BUSINESS_SLUG}".`
    );
  }
  return rows[0];
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** Maps a business row to the public config shape the Express app returned. */
export function toPublicConfig(row: BusinessRow): PublicConfig {
  return {
    name: row.name,
    shortName: row.short_name,
    tagline: row.tagline,
    hero: { headline: row.hero_headline ?? "", subhead: row.hero_subhead ?? "" },
    phoneDisplay: row.phone_display ?? "",
    phoneHref: row.phone_href ?? "",
    email: row.email ?? "",
    serviceAreas: asArray<string>(row.service_areas),
    services: asArray<PublicConfig["services"][number]>(row.services),
    trust: asArray<PublicConfig["trust"][number]>(row.trust),
    testimonials: asArray<PublicConfig["testimonials"][number]>(row.testimonials),
    colors: (typeof row.colors === "object" && row.colors !== null ? row.colors : {}) as
      PublicConfig["colors"],
    demoMode: row.demo_mode,
    testimonialsAreSamples: row.testimonials_are_samples,
  };
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** Coerces the raw `media` jsonb into the typed shape the homepage renders. */
export function readMedia(value: unknown): MediaConfig {
  const src = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const gallery = (Array.isArray(src.gallery) ? src.gallery : [])
    .map(asText)
    .filter((v): v is string => v !== null)
    .slice(0, 12);
  return { hero: asText(src.hero), gallery, about: asText(src.about) };
}

/** Coerces the raw `content` jsonb into the typed shape the homepage renders. */
export function readContent(value: unknown): ContentConfig {
  const src = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const faq = (Array.isArray(src.faq) ? src.faq : [])
    .filter(
      (entry): entry is { q: string; a: string } =>
        typeof entry === "object" &&
        entry !== null &&
        asText((entry as Record<string, unknown>).q) !== null &&
        asText((entry as Record<string, unknown>).a) !== null
    )
    .map((entry) => ({ q: asText(entry.q) as string, a: asText(entry.a) as string }))
    .slice(0, 20);
  const ctaSrc = (typeof src.cta === "object" && src.cta !== null ? src.cta : {}) as Record<
    string,
    unknown
  >;
  const serviceDetails: Record<string, string> = {};
  if (typeof src.serviceDetails === "object" && src.serviceDetails !== null) {
    for (const [key, value] of Object.entries(src.serviceDetails)) {
      const text = asText(value);
      const name = asText(key);
      if (text && name) serviceDetails[name] = text;
    }
  }
  return {
    about: asText(src.about),
    faq,
    cta: { primary: asText(ctaSrc.primary) },
    footerText: asText(src.footerText),
    serviceDetails,
  };
}

/**
 * The full site config, including the optional logo/media/content fields.
 * The homepage renders from this; /api/config keeps serving toPublicConfig()
 * so its shape never changes for existing businesses.
 */
export function toSiteConfig(row: BusinessRow): SiteConfig {
  return {
    ...toPublicConfig(row),
    logoUrl: row.logo_url,
    media: readMedia(row.media),
    content: readContent(row.content),
    templateVersion: row.template_version ?? "v1",
    status: row.status ?? "demo",
  };
}

// ---- Launch guard ---------------------------------------------------------
// In demo mode the site says so everywhere. If a config flips to real mode
// while placeholder details remain (fictional 555 phone, .example email, sample
// reviews, placeholder logo/photos/page content), the details are not really
// in yet — fail closed instead of serving a real-looking site with demo content.

/**
 * Text that marks a logo/photo/copy field as not-yet-real. Deliberately narrow:
 * real content must never trip it, while the common placeholder services
 * (placehold.co, via.placeholder.com, lorem-ipsum fillers, "[insert …]" stubs)
 * always do.
 */
const PLACEHOLDER_MARKERS = [
  "placeholder",
  "placehold",
  "lorem ipsum",
  "[insert",
  "todo:",
  "example.com",
  "your-logo",
  "your-photo",
  "your-company",
];

function looksLikePlaceholder(value: string): boolean {
  const lowered = value.toLowerCase();
  return PLACEHOLDER_MARKERS.some((marker) => lowered.includes(marker));
}

function findRealModeBlockers(cfg: SiteConfig): string[] {
  const blockers: string[] = [];
  const displayDigits = (cfg.phoneDisplay ?? "").replace(/\D/g, "").replace(/^1/, "");
  if (displayDigits.startsWith("555")) {
    blockers.push(`phoneDisplay "${cfg.phoneDisplay}" starts with 555 (placeholder number)`);
  }
  const hrefDigits = (cfg.phoneHref ?? "").replace(/\D/g, "").replace(/^1/, "");
  if (hrefDigits.startsWith("555")) {
    blockers.push(`phoneHref "${cfg.phoneHref}" starts with 555 (placeholder number)`);
  }
  const email = (cfg.email ?? "").toLowerCase();
  if (email.endsWith(".example")) {
    blockers.push(`email "${cfg.email}" ends with .example (placeholder address)`);
  }
  if (cfg.testimonialsAreSamples === true) {
    blockers.push("testimonialsAreSamples is true — reviews are still sample content");
  }
  if (cfg.logoUrl && looksLikePlaceholder(cfg.logoUrl)) {
    blockers.push(`logo_url "${cfg.logoUrl}" looks like a placeholder image`);
  }
  const mediaFields: [string, string | null][] = [
    ["media.hero", cfg.media.hero ?? null],
    ["media.about", cfg.media.about ?? null],
    ...cfg.media.gallery.map((url, i) => [`media.gallery[${i}]`, url] as [string, string]),
  ];
  for (const [field, value] of mediaFields) {
    if (value && looksLikePlaceholder(value)) {
      blockers.push(`${field} "${value}" looks like a placeholder image`);
    }
  }
  const contentFields: [string, string | null][] = [
    ["content.about", cfg.content.about ?? null],
    ["content.footerText", cfg.content.footerText ?? null],
    ["content.cta.primary", cfg.content.cta?.primary ?? null],
    ...cfg.content.faq.flatMap((entry): [string, string][] => [
      [`content.faq q "${entry.q}"`, entry.a],
    ]),
    ...Object.entries(cfg.content.serviceDetails).map(
      ([service, text]) => [`content.serviceDetails["${service}"]`, text] as [string, string]
    ),
  ];
  for (const [field, value] of contentFields) {
    if (value && looksLikePlaceholder(value)) {
      blockers.push(`${field} looks like placeholder copy`);
    }
  }
  return blockers;
}

/**
 * Refuses to serve real (non-demo) mode while placeholder content remains.
 * Demo mode always serves. Call before rendering the page or serving config.
 */
export function assertLaunchSafe(cfg: SiteConfig): void {
  if (cfg.demoMode) return;
  const blockers = findRealModeBlockers(cfg);
  if (blockers.length > 0) {
    console.error("==================================================================");
    console.error("LAUNCH GUARD: demo_mode is false, but placeholder content remains.");
    for (const b of blockers) console.error(`  - ${b}`);
    console.error("Refusing to serve in real mode. Put real business details in the");
    console.error("businesses row (set testimonials_are_samples = false once real");
    console.error("reviews are in), or set demo_mode back to true.");
    console.error("==================================================================");
    throw new Error(
      `LAUNCH_GUARD: placeholder content remains while demo_mode is false — ${blockers.join("; ")}`
    );
  }
}

/** Public config for this business, with the launch guard applied. */
export async function getPublicConfig(): Promise<PublicConfig> {
  const row = await getBusiness();
  const site = toSiteConfig(row);
  assertLaunchSafe(site);
  // Rebuild from the row so /api/config keeps its exact historical key order.
  return toPublicConfig(row);
}

/** Full site config (public config + logo/media/content), launch guard applied. */
export async function getPublicSiteConfig(): Promise<SiteConfig> {
  const site = toSiteConfig(await getBusiness());
  assertLaunchSafe(site);
  return site;
}

// ---- Admin authentication (HTTP Basic against the businesses row) ---------

/**
 * Checks a request's Basic credentials against ONE business row. Every caller
 * resolves the business it is allowed to touch first (this deployment's slug),
 * so credentials stored for business A can never open business B's data.
 */
export async function authenticateBusiness(
  request: Request,
  business: BusinessRow
): Promise<boolean> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Basic (.+)$/i.exec(header);
  if (match) {
    let decoded = "";
    try {
      decoded = Buffer.from(match[1], "base64").toString("utf8");
    } catch {
      decoded = "";
    }
    const idx = decoded.indexOf(":");
    if (idx !== -1) {
      const user = decoded.slice(0, idx);
      const pass = decoded.slice(idx + 1);
      if (user === business.admin_user && verifyPassword(business.admin_password_hash, pass)) {
        return true;
      }
    }
  }
  return false;
}

export async function authenticateAdmin(
  request: Request
): Promise<BusinessRow | null> {
  const business = await getBusiness();
  if (await authenticateBusiness(request, business)) return business;
  return null;
}

/** 401 that makes browsers show the native sign-in prompt. */
export function unauthorizedResponse(): Response {
  return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
    status: 401,
    headers: {
      "content-type": "application/json",
      "www-authenticate": 'Basic realm="admin", charset="UTF-8"',
    },
  });
}

// ---- Business duplication (master template → customer copy) ---------------

export type DuplicateBusinessResult = {
  /** The freshly created customer row. */
  business: BusinessRow;
  /** Admin username for the copy (carried over from the source row). */
  adminUser: string;
  /**
   * The new admin password, shown once at creation time. Only its scrypt hash
   * is stored — never persisted anywhere else, never copied into an export.
   */
  adminPassword: string;
};

function generateAdminPassword(): string {
  // ~24-character URL-safe password from 18 random bytes. Fresh for every copy.
  return randomBytes(18).toString("base64url");
}

/**
 * Creates a customer copy of an existing business: the config columns are
 * copied, the admin password is freshly generated (scrypt), demo_mode stays on
 * and the row lands as a 'draft' — and NO leads are copied, ever. Leads belong
 * to the business that collected them; each customer deployment then gets its
 * own database via the Phase 3 export.
 */
export async function duplicateBusiness(
  sourceSlug: string,
  newSlug: string
): Promise<DuplicateBusinessResult> {
  const slug = newSlug.trim().toLowerCase();
  if (!isBusinessSlug(slug)) {
    throw new Error(`duplicateBusiness: "${newSlug}" is not a valid business slug.`);
  }
  if (slug === sourceSlug.trim().toLowerCase()) {
    throw new Error("duplicateBusiness: the new slug must differ from the source slug.");
  }

  await ensureReady();
  const s = sql();
  const source = (await s`select * from businesses where slug = ${sourceSlug}`) as BusinessRow[];
  if (source.length === 0) {
    throw new Error(`duplicateBusiness: source business "${sourceSlug}" not found.`);
  }
  const src = source[0];
  const clash = (await s`select id from businesses where slug = ${slug}`) as { id: number }[];
  if (clash.length > 0) {
    throw new Error(`duplicateBusiness: a business with slug "${slug}" already exists.`);
  }

  const adminPassword = generateAdminPassword();
  const rows = (await s`insert into businesses
      (slug, name, short_name, tagline, hero_headline, hero_subhead,
       phone_display, phone_href, email, service_areas, services, trust,
       testimonials, colors, logo_url, media, content, template_version,
       demo_mode, testimonials_are_samples, status, admin_user, admin_password_hash)
    values (${slug}, ${src.name}, ${src.short_name}, ${src.tagline},
      ${src.hero_headline}, ${src.hero_subhead},
      ${src.phone_display}, ${src.phone_href}, ${src.email},
      ${JSON.stringify(asArray(src.service_areas))}::jsonb,
      ${JSON.stringify(asArray(src.services))}::jsonb,
      ${JSON.stringify(asArray(src.trust))}::jsonb,
      ${JSON.stringify(asArray(src.testimonials))}::jsonb,
      ${JSON.stringify(src.colors ?? {})}::jsonb,
      ${src.logo_url},
      ${JSON.stringify(src.media ?? {})}::jsonb,
      ${JSON.stringify(src.content ?? {})}::jsonb,
      ${src.template_version ?? "v1"},
      true, ${src.testimonials_are_samples}, 'draft',
      ${asText(src.admin_user) ?? "admin"}, ${hashPassword(adminPassword)})
    returning *`) as BusinessRow[];

  return { business: rows[0], adminUser: rows[0].admin_user, adminPassword };
}

// ---- Leads ----------------------------------------------------------------

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

export function toLeadDTO(row: Record<string, unknown>): LeadDTO {
  return {
    id: String(row.id),
    name: String(row.name),
    phone: String(row.phone),
    email: String(row.email),
    address: String(row.address),
    service: String(row.service),
    status: String(row.status) as LeadStatus,
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  };
}

/** Newest first, scoped to one business. */
export async function listLeads(businessId: number): Promise<LeadDTO[]> {
  const rows = (await sql()`
    select id, name, phone, email, address, service, status, created_at, updated_at
    from leads
    where business_id = ${businessId}
    order by created_at desc`) as Record<string, unknown>[];
  return rows.map(toLeadDTO);
}

export async function insertLead(
  businessId: number,
  lead: { name: string; phone: string; email: string; address: string; service: string }
): Promise<string> {
  const rows = (await sql()`
    insert into leads (business_id, name, phone, email, address, service, status)
    values (${businessId}, ${lead.name}, ${lead.phone}, ${lead.email}, ${lead.address}, ${lead.service}, 'New')
    returning id`) as { id: string }[];
  return rows[0].id;
}

export async function updateLeadStatus(
  businessId: number,
  leadId: string,
  status: LeadStatus
): Promise<LeadDTO | null> {
  const rows = (await sql()`
    update leads set status = ${status}, updated_at = now()
    where id = ${leadId} and business_id = ${businessId}
    returning id, name, phone, email, address, service, status, created_at, updated_at`) as Record<
    string,
    unknown
  >[];
  if (rows.length === 0) return null;
  return toLeadDTO(rows[0]);
}
