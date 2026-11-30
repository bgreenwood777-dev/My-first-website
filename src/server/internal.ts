/**
 * Internal customer management (Phase 2) — server-only.
 *
 * The /internal dashboard lets the owner run the website business: create a
 * customer by duplicating the master template, edit their business details,
 * mark the project delivered, and track the setup fee and maintenance plan.
 * Payments are tracked as STATUS ONLY — no invoicing integration (owner's
 * decision, 2026-11-29).
 *
 * Security model:
 *  - The dashboard exists only when BOTH `INTERNAL_ENABLED` ("1"/"true") and
 *    `INTERNAL_ADMIN_PASSWORD` are set. Otherwise everything here 404s, so it
 *    can never appear by accident on the live site or in a customer export.
 *  - HTTP requests authenticate with HTTP Basic against
 *    `INTERNAL_ADMIN_PASSWORD` (any username), compared timing-safely.
 *  - The generated admin password of a new customer copy is returned exactly
 *    once, by createCustomer(); only its scrypt hash is stored (inside
 *    duplicateBusiness()). No function here ever reads or returns
 *    `admin_user`, `admin_password_hash`, or any leads.
 *  - The `customers` table is additive (create-table-if-not-exists); nothing
 *    here writes to `businesses` beyond the whitelisted public identity
 *    fields of a customer-linked row, and the master template's own row is
 *    never editable through this module.
 */
import { timingSafeEqual } from "node:crypto";

import { sql } from "~/db";
import {
  DEFAULT_BUSINESS_SLUG,
  duplicateBusiness,
  isBusinessSlug,
  toSiteConfig,
  type BusinessRow,
} from "~/server/business";
import type {
  CustomerDTO,
  CustomerPreview,
  MaintenanceStatus,
  ProjectStatus,
  SetupFeeStatus,
} from "~/types";

// ---- Gate ------------------------------------------------------------------

/** The /internal dashboard only exists when this is "1" or "true". */
export function internalEnabled(): boolean {
  const flag = (process.env.INTERNAL_ENABLED ?? "").trim().toLowerCase();
  return flag === "1" || flag === "true";
}

/** Without the password secret the dashboard is disabled entirely (404). */
export function internalPasswordConfigured(): boolean {
  return (process.env.INTERNAL_ADMIN_PASSWORD ?? "").length > 0;
}

export type InternalAccess = "ok" | "disabled" | "unauthorized";

/**
 * Gate for every /internal page and /api/internal endpoint. "disabled" means
 * the dashboard does not exist in this deployment (404, no data, no markup);
 * "unauthorized" means it exists but the request lacks the password (401).
 */
export function checkInternalAccess(request: Request): InternalAccess {
  if (!internalEnabled() || !internalPasswordConfigured()) return "disabled";
  const header = request.headers.get("authorization") ?? "";
  const match = /^Basic (.+)$/i.exec(header);
  if (!match) return "unauthorized";
  let decoded = "";
  try {
    decoded = Buffer.from(match[1], "base64").toString("utf8");
  } catch {
    return "unauthorized";
  }
  const idx = decoded.indexOf(":");
  const password = idx === -1 ? "" : decoded.slice(idx + 1);
  const expected = process.env.INTERNAL_ADMIN_PASSWORD ?? "";
  const given = Buffer.from(password, "utf8");
  const want = Buffer.from(expected, "utf8");
  if (given.length !== want.length || given.length === 0) return "unauthorized";
  return timingSafeEqual(given, want) ? "ok" : "unauthorized";
}

/** Bare 404 — indistinguishable from any other non-existent route. */
export function internalNotFoundResponse(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

/** 401 that makes browsers show the native sign-in prompt. */
export function internalUnauthorizedResponse(): Response {
  return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
    status: 401,
    headers: {
      "content-type": "application/json",
      "www-authenticate": 'Basic realm="internal", charset="UTF-8"',
    },
  });
}

/**
 * Runs `handler` only when the gate passes; returns the right 404/401 Response
 * otherwise. Every /api/internal route wraps its handlers with this.
 */
export async function withInternalAccess(
  request: Request,
  handler: () => Promise<Response> | Response
): Promise<Response> {
  const access = checkInternalAccess(request);
  if (access === "disabled") return internalNotFoundResponse();
  if (access === "unauthorized") return internalUnauthorizedResponse();
  return handler();
}

// ---- Schema (additive; businesses and leads are never touched) -------------

let customersReady: Promise<void> | null = null;

/** Creates the `customers` table exactly once per process. */
export function ensureCustomersReady(): Promise<void> {
  customersReady ??= initCustomers().catch((err) => {
    customersReady = null; // allow a retry on the next request
    throw err;
  });
  return customersReady;
}

async function initCustomers(): Promise<void> {
  const s = sql();
  await s`create table if not exists customers (
    id serial primary key,
    business_id int not null unique references businesses(id) on delete cascade,
    company text not null,
    contact_name text,
    contact_email text,
    contact_phone text,
    project_status text not null default 'Lead'
      check (project_status in ('Lead','Configuring','In Review','Delivered','Live','Maintenance','Archived')),
    setup_fee_status text not null default 'Unpaid'
      check (setup_fee_status in ('Unpaid','Invoiced','Paid')),
    setup_fee_amount int not null default 150000,
    maintenance_status text not null default 'None'
      check (maintenance_status in ('None','Active','Paused','Cancelled')),
    maintenance_amount int not null default 9900,
    maintenance_started_at timestamptz,
    delivered_at timestamptz,
    notes text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`;
}

// ---- Mapping ---------------------------------------------------------------

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * The joined `customers ⨝ businesses` query every read here uses. The selected
 * business columns are a fixed whitelist of public identity fields —
 * credentials and lead data are structurally absent from every result.
 */
async function customerRowsById(id: number): Promise<Record<string, unknown>[]> {
  return (await sql()`
    select c.id, c.business_id, c.company, c.contact_name, c.contact_email,
           c.contact_phone, c.project_status, c.setup_fee_status,
           c.setup_fee_amount, c.maintenance_status, c.maintenance_amount,
           c.maintenance_started_at, c.delivered_at, c.notes, c.created_at, c.updated_at,
           b.id as b_id, b.slug, b.name as b_name, b.short_name as b_short_name,
           b.tagline as b_tagline, b.hero_headline as b_hero_headline,
           b.hero_subhead as b_hero_subhead, b.phone_display as b_phone_display,
           b.phone_href as b_phone_href, b.email as b_email,
           b.demo_mode as b_demo_mode, b.status as b_status, b.created_at as b_created_at
    from customers c
    join businesses b on b.id = c.business_id
    where c.id = ${id}
    order by c.created_at desc`) as unknown as Record<string, unknown>[];
}

/**
 * Maps one joined `customers ⨝ businesses` row to the client-safe DTO. Pure,
 * so tests can prove no credential or lead field can pass through it.
 */
export function toCustomerDTO(row: Record<string, unknown>): CustomerDTO {
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    company: String(row.company ?? ""),
    contact_name: asStringOrNull(row.contact_name),
    contact_email: asStringOrNull(row.contact_email),
    contact_phone: asStringOrNull(row.contact_phone),
    project_status: String(row.project_status ?? "Lead") as ProjectStatus,
    setup_fee_status: String(row.setup_fee_status ?? "Unpaid") as SetupFeeStatus,
    setup_fee_amount: Number(row.setup_fee_amount ?? 150000),
    maintenance_status: String(row.maintenance_status ?? "None") as MaintenanceStatus,
    maintenance_amount: Number(row.maintenance_amount ?? 9900),
    maintenance_started_at: iso(row.maintenance_started_at),
    delivered_at: iso(row.delivered_at),
    notes: typeof row.notes === "string" ? row.notes : "",
    business: {
      id: String(row.b_id ?? row.business_id ?? ""),
      slug: String(row.slug ?? ""),
      name: String(row.b_name ?? ""),
      short_name: asStringOrNull(row.b_short_name),
      tagline: asStringOrNull(row.b_tagline),
      hero_headline: asStringOrNull(row.b_hero_headline),
      hero_subhead: asStringOrNull(row.b_hero_subhead),
      phone_display: asStringOrNull(row.b_phone_display),
      phone_href: asStringOrNull(row.b_phone_href),
      email: asStringOrNull(row.b_email),
      demo_mode: row.b_demo_mode === true,
      status: asStringOrNull(row.b_status),
    },
    created_at: iso(row.created_at) ?? "",
    updated_at: iso(row.updated_at) ?? "",
  };
}

// ---- Reads -----------------------------------------------------------------

/** All customer projects, newest first. */
export async function listCustomers(): Promise<CustomerDTO[]> {
  await ensureCustomersReady();
  const rows = (await sql()`
    select c.id, c.business_id, c.company, c.contact_name, c.contact_email,
           c.contact_phone, c.project_status, c.setup_fee_status,
           c.setup_fee_amount, c.maintenance_status, c.maintenance_amount,
           c.maintenance_started_at, c.delivered_at, c.notes, c.created_at, c.updated_at,
           b.id as b_id, b.slug, b.name as b_name, b.short_name as b_short_name,
           b.tagline as b_tagline, b.hero_headline as b_hero_headline,
           b.hero_subhead as b_hero_subhead, b.phone_display as b_phone_display,
           b.phone_href as b_phone_href, b.email as b_email,
           b.demo_mode as b_demo_mode, b.status as b_status, b.created_at as b_created_at
    from customers c
    join businesses b on b.id = c.business_id
    order by c.created_at desc`) as unknown as Record<string, unknown>[];
  return rows.map(toCustomerDTO);
}

export async function getCustomerById(id: number): Promise<CustomerDTO | null> {
  await ensureCustomersReady();
  const rows = await customerRowsById(id);
  return rows.length === 1 ? toCustomerDTO(rows[0]) : null;
}

/**
 * The public site config of a customer's business, for the dashboard's inline
 * preview. Same shape the homepage renders; contains no credentials.
 */
export async function getCustomerPreview(customerId: number): Promise<CustomerPreview | null> {
  const customer = await getCustomerById(customerId);
  if (!customer) return null;
  const rows = (await sql()`
    select * from businesses where id = ${Number(customer.business.id)}`) as unknown as BusinessRow[];
  if (rows.length !== 1) return null;
  return { company: customer.company, siteConfig: toSiteConfig(rows[0]) };
}

// ---- Create ----------------------------------------------------------------

export type CreateCustomerInput = {
  slug: string;
  company: string;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  notes?: string;
};

export type CreateCustomerResult = {
  customer: CustomerDTO;
  adminUser: string;
  /**
   * The new admin password, in the response exactly once. Only its scrypt hash
   * is stored; nothing ever returns it again.
   */
  adminPassword: string;
};

/**
 * Creates a customer project: duplicates the master template into a fresh
 * `businesses` row (fresh admin password, demo mode, no leads copied) and
 * links a `customers` row to it. Throws if the slug is taken or invalid.
 */
export async function createCustomer(input: CreateCustomerInput): Promise<CreateCustomerResult> {
  await ensureCustomersReady();
  const dup = await duplicateBusiness(DEFAULT_BUSINESS_SLUG, input.slug);
  const inserted = (await sql()`
    insert into customers
      (business_id, company, contact_name, contact_email, contact_phone, notes)
    values (${dup.business.id}, ${input.company}, ${input.contactName ?? null},
      ${input.contactEmail ?? null}, ${input.contactPhone ?? null}, ${input.notes ?? ""})
    returning id`) as { id: number }[];
  const customer = await getCustomerById(inserted[0].id);
  if (!customer) throw new Error("createCustomer: customer row vanished after insert.");
  return { customer, adminUser: dup.adminUser, adminPassword: dup.adminPassword };
}

// ---- Update ----------------------------------------------------------------

export type CustomerPatch = {
  company?: string;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  projectStatus?: ProjectStatus;
  setupFeeStatus?: SetupFeeStatus;
  setupFeeAmount?: number;
  maintenanceStatus?: MaintenanceStatus;
  maintenanceAmount?: number;
  notes?: string;
};

/**
 * Applies a partial update to one customer row. Setting project_status to
 * "Delivered" stamps delivered_at (once); setting maintenance_status to
 * "Active" stamps maintenance_started_at (once). Unknown id → null.
 */
export async function updateCustomer(
  id: number,
  patch: CustomerPatch
): Promise<CustomerDTO | null> {
  await ensureCustomersReady();
  const currentRows = await customerRowsById(id);
  if (currentRows.length !== 1) return null;
  const cur = toCustomerDTO(currentRows[0]);

  const company = patch.company !== undefined ? patch.company : cur.company;
  const contactName = patch.contactName !== undefined ? patch.contactName : cur.contact_name;
  const contactEmail = patch.contactEmail !== undefined ? patch.contactEmail : cur.contact_email;
  const contactPhone = patch.contactPhone !== undefined ? patch.contactPhone : cur.contact_phone;
  const projectStatus = patch.projectStatus ?? cur.project_status;
  const setupFeeStatus = patch.setupFeeStatus ?? cur.setup_fee_status;
  const setupFeeAmount = patch.setupFeeAmount ?? cur.setup_fee_amount;
  const maintenanceStatus = patch.maintenanceStatus ?? cur.maintenance_status;
  const maintenanceAmount = patch.maintenanceAmount ?? cur.maintenance_amount;
  const notes = patch.notes !== undefined ? patch.notes : cur.notes;

  let deliveredAt = cur.delivered_at;
  if (projectStatus === "Delivered" && cur.project_status !== "Delivered" && !deliveredAt) {
    deliveredAt = new Date().toISOString();
  }
  let maintenanceStartedAt = cur.maintenance_started_at;
  if (
    maintenanceStatus === "Active" &&
    cur.maintenance_status !== "Active" &&
    !maintenanceStartedAt
  ) {
    maintenanceStartedAt = new Date().toISOString();
  }

  await sql()`update customers set
      company = ${company},
      contact_name = ${contactName},
      contact_email = ${contactEmail},
      contact_phone = ${contactPhone},
      project_status = ${projectStatus},
      setup_fee_status = ${setupFeeStatus},
      setup_fee_amount = ${setupFeeAmount},
      maintenance_status = ${maintenanceStatus},
      maintenance_amount = ${maintenanceAmount},
      maintenance_started_at = ${maintenanceStartedAt},
      delivered_at = ${deliveredAt},
      notes = ${notes},
      updated_at = now()
    where id = ${id}`;
  return getCustomerById(id);
}

/** The public identity fields of a customer's business that are editable. */
export type BusinessPatch = {
  name?: string;
  short_name?: string | null;
  tagline?: string | null;
  hero_headline?: string | null;
  hero_subhead?: string | null;
  phone_display?: string | null;
  phone_href?: string | null;
  email?: string | null;
};

const BUSINESS_PATCH_FIELDS = [
  "name",
  "short_name",
  "tagline",
  "hero_headline",
  "hero_subhead",
  "phone_display",
  "phone_href",
  "email",
] as const;

/**
 * Edits the public identity fields of a customer's `businesses` row. Only
 * businesses linked through a `customers` row can be edited, and only these
 * whitelisted columns — credentials, demo/status flags and the master
 * template's own row are out of reach.
 */
export async function updateCustomerBusiness(
  customerId: number,
  patch: BusinessPatch
): Promise<CustomerDTO | null> {
  await ensureCustomersReady();
  const currentRows = await customerRowsById(customerId);
  if (currentRows.length !== 1) return null;
  const cur = toCustomerDTO(currentRows[0]);
  const businessId = Number(cur.business.id);

  const existing = (await sql()`
    select name, short_name, tagline, hero_headline, hero_subhead,
           phone_display, phone_href, email
    from businesses where id = ${businessId}`) as Record<string, unknown>[];
  if (existing.length !== 1) return null;
  const biz = existing[0];

  const merged: Record<string, string | null> = {};
  for (const field of BUSINESS_PATCH_FIELDS) {
    const incoming = patch[field as keyof BusinessPatch];
    merged[field] = incoming !== undefined ? incoming : (asStringOrNull(biz[field]) ?? null);
  }
  if (merged.name === null || merged.name.trim() === "") {
    throw new Error("updateCustomerBusiness: name cannot be empty.");
  }

  await sql()`update businesses set
      name = ${merged.name},
      short_name = ${merged.short_name},
      tagline = ${merged.tagline},
      hero_headline = ${merged.hero_headline},
      hero_subhead = ${merged.hero_subhead},
      phone_display = ${merged.phone_display},
      phone_href = ${merged.phone_href},
      email = ${merged.email}
    where id = ${businessId}`;
  return getCustomerById(customerId);
}

/** Re-exported so the API routes validate slugs through one implementation. */
export { isBusinessSlug };
