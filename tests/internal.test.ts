/**
 * Phase 2 internal-dashboard tests (`bun test`).
 *
 * Pure unit tests always run: the fail-closed gate (404 while
 * INTERNAL_ENABLED/INTERNAL_ADMIN_PASSWORD are missing) and the client-safe
 * customer DTO (proven unable to carry credentials or leads).
 *
 * Database tests run only when DATABASE_URL is set, use throwaway
 * `qa-cust…` slugs and clean up after themselves. The master template's row
 * and its leads are never modified.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { sql } from "~/db";
import {
  checkInternalAccess,
  createCustomer,
  ensureCustomersReady,
  getCustomerById,
  getCustomerPreview,
  internalEnabled,
  internalPasswordConfigured,
  listCustomers,
  toCustomerDTO,
  updateCustomer,
  updateCustomerBusiness,
  type CreateCustomerResult,
} from "~/server/internal";
import { getBusiness, listLeads, verifyPassword, type BusinessRow } from "~/server/business";

// ---- Unit tests: the gate (no database) ------------------------------------

function withEnv(
  vars: Record<string, string | undefined>,
  fn: () => void
): void {
  const saved: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) saved[key] = process.env[key];
  try {
    for (const [key, value] of Object.entries(vars)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe("internal gate", () => {
  test("is disabled while INTERNAL_ENABLED is unset or not 1/true", () => {
    withEnv({ INTERNAL_ENABLED: undefined, INTERNAL_ADMIN_PASSWORD: "secret" }, () => {
      expect(internalEnabled()).toBe(false);
      expect(
        checkInternalAccess(new Request("https://x/internal", { headers: {} }))
      ).toBe("disabled");
      expect(internalPasswordConfigured()).toBe(true);
    });
    withEnv({ INTERNAL_ENABLED: "yes" }, () => {
      expect(internalEnabled()).toBe(false);
    });
    withEnv({ INTERNAL_ENABLED: "0" }, () => {
      expect(internalEnabled()).toBe(false);
    });
  });

  test("is disabled while INTERNAL_ADMIN_PASSWORD is unset — route must 404", () => {
    withEnv({ INTERNAL_ENABLED: "1", INTERNAL_ADMIN_PASSWORD: undefined }, () => {
      expect(internalPasswordConfigured()).toBe(false);
      expect(checkInternalAccess(new Request("https://x/internal"))).toBe("disabled");
    });
    withEnv({ INTERNAL_ENABLED: "1", INTERNAL_ADMIN_PASSWORD: "" }, () => {
      expect(internalPasswordConfigured()).toBe(false);
    });
  });

  test("enabled + configured: wrong or missing credentials are unauthorized", () => {
    withEnv({ INTERNAL_ENABLED: "1", INTERNAL_ADMIN_PASSWORD: "correct horse" }, () => {
      expect(checkInternalAccess(new Request("https://x/internal"))).toBe("unauthorized");
      expect(
        checkInternalAccess(
          new Request("https://x/internal", { headers: { authorization: "Basic aW50ZXJuYWw6d3Jvbmc=" } }) // internal:wrong
        )
      ).toBe("unauthorized");
      expect(
        checkInternalAccess(
          new Request("https://x/internal", { headers: { authorization: "Basic not-base64!!" } })
        )
      ).toBe("unauthorized");
    });
  });

  test("enabled + configured: the right password opens the dashboard (any username)", () => {
    const ok = btoa("owner:correct horse");
    withEnv({ INTERNAL_ENABLED: "1", INTERNAL_ADMIN_PASSWORD: "correct horse" }, () => {
      expect(
        checkInternalAccess(
          new Request("https://x/internal", { headers: { authorization: `Basic ${ok}` } })
        )
      ).toBe("ok");
    });
  });
});

// ---- Unit tests: the client-safe DTO (no database) --------------------------

describe("customer DTO", () => {
  test("carries no credentials and no leads, ever", () => {
    const dto = toCustomerDTO({
      id: 7,
      business_id: 42,
      company: "Acme Heating",
      contact_name: "Jo Owner",
      contact_email: "jo@acmeheating.net",
      contact_phone: "(303) 555-0143",
      project_status: "Configuring",
      setup_fee_status: "Invoiced",
      setup_fee_amount: 150000,
      maintenance_status: "None",
      maintenance_amount: 9900,
      maintenance_started_at: null,
      delivered_at: null,
      notes: "Met at the trade show.",
      created_at: new Date("2026-11-30T10:00:00Z"),
      updated_at: new Date("2026-11-30T10:00:00Z"),
      // Joined business columns — including everything sensitive:
      b_id: 42,
      slug: "acme-heating",
      b_name: "Acme Heating & Air",
      b_short_name: "Acme",
      b_tagline: "Cool under pressure.",
      b_hero_headline: "Fixes fast.",
      b_hero_subhead: "Same day.",
      b_phone_display: "(303) 555-0100",
      b_phone_href: "tel:+13035550100",
      b_email: "hello@acmeheating.net",
      b_demo_mode: true,
      b_status: "draft",
      b_created_at: new Date("2026-11-30T09:00:00Z"),
      admin_user: "admin",
      admin_password_hash: "scrypt$salt$hash",
      leads: [{ id: "leak" }],
    });
    const flat = JSON.stringify(dto);
    expect(flat).not.toContain("admin_password_hash");
    expect(flat).not.toContain("admin_user");
    expect(flat).not.toContain("password");
    expect(flat).not.toContain("leads");
    expect(Object.keys(dto.business).sort()).toEqual([
      "demo_mode",
      "email",
      "hero_headline",
      "hero_subhead",
      "id",
      "name",
      "phone_display",
      "phone_href",
      "short_name",
      "slug",
      "status",
      "tagline",
    ]);
    expect(dto.project_status).toBe("Configuring");
    expect(dto.setup_fee_amount).toBe(150000);
    expect(dto.business.demo_mode).toBe(true);
  });
});

// ---- Database tests: create, edit, deliver, pay -----------------------------

const RUN = `qa-cust${Date.now().toString(36).slice(-8)}`;
const slugA = `${RUN}a`;
const slugB = `${RUN}b`;

let summitBefore: BusinessRow;
let summitLeadsBefore: number;
let createdA: CreateCustomerResult;

const dbTests = process.env.DATABASE_URL ? describe : describe.skip;

dbTests("customers table + internal dashboard flows", () => {
  let customersBefore = 0;
  beforeAll(async () => {
    // Remove leftovers from any earlier interrupted run.
    await sql()`delete from businesses where slug like 'qa-cust%'`;
    summitBefore = await getBusiness();
    summitLeadsBefore = (await listLeads(summitBefore.id)).length;
    await ensureCustomersReady();
    const countRows = (await sql()`select count(*)::int as n from customers`) as unknown as {
      n: number;
    }[];
    customersBefore = countRows[0].n;
    createdA = await createCustomer({
      slug: slugA,
      company: "QA Heating Co",
      contactName: "Jo Owner",
      contactEmail: "jo@qaheating.example",
      contactPhone: "(555) 010-7700",
      notes: "Throwaway project for tests.",
    });
    await createCustomer({ slug: slugB, company: "QA Second Co" });
  });

  test("creating a customer duplicates the master with fresh demo credentials", async () => {
    const a = createdA.customer;
    expect(a.company).toBe("QA Heating Co");
    expect(a.business.slug).toBe(slugA);
    expect(a.business.name).toBe(summitBefore.name); // copied config
    expect(a.business.demo_mode).toBe(true);
    expect(a.business.status).toBe("draft");
    expect(a.project_status).toBe("Lead");
    expect(a.setup_fee_status).toBe("Unpaid");
    expect(a.setup_fee_amount).toBe(150000); // $1,500 default
    expect(a.maintenance_status).toBe("None");
    expect(a.maintenance_amount).toBe(9900); // $99 default
    expect(a.delivered_at).toBeNull();
    expect(a.notes).toBe("Throwaway project for tests.");
    // Fresh credentials: verify against the shown-once password only.
    const rows = (await sql()`select admin_user, admin_password_hash from businesses where slug = ${slugA}`) as {
      admin_user: string;
      admin_password_hash: string | null;
    }[];
    expect(rows).toHaveLength(1);
    expect(verifyPassword(rows[0].admin_password_hash, createdA.adminPassword)).toBe(true);
    expect(verifyPassword(summitBefore.admin_password_hash, createdA.adminPassword)).toBe(false);
    // And duplicating copied no leads.
    expect(await listLeads(Number(a.business.id))).toHaveLength(0);
  });

  test("the customers table is additive: master row and leads untouched", async () => {
    const master = (await sql()`select * from businesses where slug = 'summit'`) as BusinessRow[];
    expect(master).toHaveLength(1);
    expect(master[0].admin_password_hash).toBe(summitBefore.admin_password_hash);
    expect(master[0].name).toBe(summitBefore.name);
    expect(master[0].phone_display).toBe(summitBefore.phone_display);
    expect((await listLeads(summitBefore.id)).length).toBe(summitLeadsBefore);
  });

  test("listCustomers shows every project; getCustomerById scopes by id", async () => {
    const all = await listCustomers();
    const mine = all.filter((c) => c.business.slug.startsWith(RUN));
    expect(mine).toHaveLength(2);
    expect(mine.map((c) => c.company)).toContain("QA Heating Co");
    const one = await getCustomerById(Number(createdA.customer.id));
    expect(one?.business.slug).toBe(slugA);
    expect(await getCustomerById(99999999)).toBeNull();
  });

  test("updateCustomer tracks statuses, delivery date, maintenance and payments", async () => {
    const id = Number(createdA.customer.id);
    const updated = await updateCustomer(id, {
      projectStatus: "Delivered",
      setupFeeStatus: "Paid",
      setupFeeAmount: 150000,
      maintenanceStatus: "Active",
      maintenanceAmount: 9900,
      notes: "Delivered and paid.",
    });
    expect(updated?.project_status).toBe("Delivered");
    expect(updated?.delivered_at).not.toBeNull();
    expect(updated?.setup_fee_status).toBe("Paid");
    expect(updated?.maintenance_status).toBe("Active");
    expect(updated?.maintenance_started_at).not.toBeNull();
    expect(updated?.notes).toBe("Delivered and paid.");
    // Stamps are set once; moving status away and back does not reset them.
    const moved = await updateCustomer(id, { projectStatus: "Live" });
    expect(moved?.delivered_at).toBe(updated?.delivered_at);
    const back = await updateCustomer(id, { projectStatus: "Delivered" });
    expect(back?.delivered_at).toBe(updated?.delivered_at);
  });

  test("updateCustomerBusiness edits only whitelisted fields of the linked row", async () => {
    const id = Number(createdA.customer.id);
    const updated = await updateCustomerBusiness(id, {
      name: "QA Heating & Air LLC",
      phone_display: "(555) 010-7701",
      phone_href: "tel:+15550107701",
      email: "front@qaheating.example",
      short_name: "QA",
    });
    expect(updated?.business.name).toBe("QA Heating & Air LLC");
    expect(updated?.business.phone_display).toBe("(555) 010-7701");
    expect(updated?.business.short_name).toBe("QA");
    const row = (await sql()`select * from businesses where slug = ${slugA}`) as BusinessRow[];
    expect(row[0].demo_mode).toBe(true); // flags unreachable
    expect(row[0].status).toBe("draft");
    expect(row[0].admin_password_hash).not.toBeNull();
    // Master's row is out of reach entirely.
    const master = (await sql()`select * from businesses where slug = 'summit'`) as BusinessRow[];
    expect(master[0].name).toBe(summitBefore.name);
    expect(master[0].phone_display).toBe(summitBefore.phone_display);
    expect(await updateCustomerBusiness(99999999, { name: "X" })).toBeNull();
  });

  test("preview carries the public site config and no credentials", async () => {
    const preview = await getCustomerPreview(Number(createdA.customer.id));
    expect(preview?.company).toBe("QA Heating Co");
    expect(preview?.siteConfig.name).toBe("QA Heating & Air LLC");
    expect(preview?.siteConfig.demoMode).toBe(true);
    const flat = JSON.stringify(preview);
    expect(flat).not.toContain("admin_password_hash");
    expect(flat).not.toContain("admin_user");
    expect(await getCustomerPreview(99999999)).toBeNull();
  });

  test("duplicate slugs are refused and unknown ids never update", async () => {
    expect(createCustomer({ slug: "summit", company: "X" })).rejects.toThrow(
      /differ from the source|already exists/
    );
    expect(createCustomer({ slug: slugA, company: "X" })).rejects.toThrow(/already exists/);
    expect(await updateCustomer(99999999, { notes: "x" })).toBeNull();
  });

  test("cleanup removes the throwaway projects and leaves the master intact", async () => {
    await sql()`delete from businesses where slug like 'qa-cust%'`;
    const customersAfter = (await sql()`select count(*)::int as n from customers`) as unknown as {
      n: number;
    }[];
    expect(customersAfter[0].n).toBe(customersBefore);
    const leftover = (await sql()`select id from businesses where slug like 'qa-cust%'`) as {
      id: number;
    }[];
    expect(leftover).toHaveLength(0);
    const master = (await sql()`select * from businesses where slug = 'summit'`) as BusinessRow[];
    expect(master).toHaveLength(1);
    expect((await listLeads(master[0].id)).length).toBe(summitLeadsBefore);
  });

  afterAll(async () => {
    // Safety net in case an assertion above failed mid-way.
    await sql()`delete from businesses where slug like 'qa-cust%'`;
  });
});

test("schema helper exists", () => {
  expect(typeof ensureCustomersReady).toBe("function");
});
