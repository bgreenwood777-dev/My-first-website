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
import type { LeadDTO, LeadStatus, PublicConfig } from "~/types";

export const BUSINESS_SLUG = "summit";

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

  // Seed the demo business once (insert only if the slug is absent).
  const existing = (await s`
    select id, admin_password_hash from businesses where slug = ${BUSINESS_SLUG}`) as {
    id: number;
    admin_password_hash: string | null;
  }[];
  if (existing.length === 0) {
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
    slug: BUSINESS_SLUG,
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
  const rows = (await sql()`select * from businesses where slug = ${BUSINESS_SLUG}`) as BusinessRow[];
  if (rows.length === 0) {
    throw new Error(`Business "${BUSINESS_SLUG}" is not seeded.`);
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

// ---- Launch guard ---------------------------------------------------------
// In demo mode the site says so everywhere. If a config flips to real mode
// while placeholder details remain (fictional 555 phone, .example email, sample
// reviews), the details are not really in yet — fail closed instead of serving
// a real-looking site with demo content.

function findRealModeBlockers(cfg: PublicConfig): string[] {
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
  return blockers;
}

/**
 * Refuses to serve real (non-demo) mode while placeholder content remains.
 * Demo mode always serves. Call before rendering the page or serving config.
 */
export function assertLaunchSafe(cfg: PublicConfig): void {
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
    throw new Error("LAUNCH_GUARD: placeholder content remains while demo_mode is false");
  }
}

/** Public config for this business, with the launch guard applied. */
export async function getPublicConfig(): Promise<PublicConfig> {
  const cfg = toPublicConfig(await getBusiness());
  assertLaunchSafe(cfg);
  return cfg;
}

// ---- Admin authentication (HTTP Basic against the businesses row) ---------

export async function authenticateAdmin(
  request: Request
): Promise<BusinessRow | null> {
  const business = await getBusiness();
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
        return business;
      }
    }
  }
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
