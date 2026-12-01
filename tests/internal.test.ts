/**
 * Phase 2 internal-dashboard tests (`bun test`).
 *
 * Pure unit tests always run: the fail-closed gate (404 while
 * INTERNAL_ADMIN_PASSWORD is unset — with no other flag involved) and the
 * client-safe customer DTO (proven unable to carry credentials or leads).
 *
 * Database tests run only when DATABASE_URL is set, use throwaway
 * `qa-cust…` slugs and clean up after themselves. The master template's row
 * and its leads are never modified.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { sql } from "~/db";
import {
  checkInternalAccess,
  createBillableWork,
  createCustomer,
  ensureCustomersReady,
  getCustomerById,
  getCustomerPreview,
  getServiceRules,
  internalPasswordConfigured,
  listBillableWork,
  listCustomers,
  listMaintenancePlans,
  PLAN_SEED,
  RULES_SEED,
  toCustomerDTO,
  updateBillableWork,
  updateCustomer,
  updateCustomerBusiness,
  updateMaintenancePlan,
  updateServiceRules,
  type BillableWorkDTO,
  type CreateCustomerResult,
  type MaintenancePlanDTO,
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
  test("404s while INTERNAL_ADMIN_PASSWORD is unset — the password is the only gate", () => {
    withEnv({ INTERNAL_ADMIN_PASSWORD: undefined }, () => {
      expect(internalPasswordConfigured()).toBe(false);
      expect(checkInternalAccess(new Request("https://x/internal", { headers: {} }))).toBe("disabled");
      expect(checkInternalAccess(new Request("https://x/api/internal/customers"))).toBe("disabled");
    });
    withEnv({ INTERNAL_ADMIN_PASSWORD: "" }, () => {
      expect(internalPasswordConfigured()).toBe(false);
      expect(checkInternalAccess(new Request("https://x/internal"))).toBe("disabled");
    });
  });

  test("no second flag exists: INTERNAL_ENABLED is ignored either way", () => {
    withEnv({ INTERNAL_ADMIN_PASSWORD: undefined, INTERNAL_ENABLED: "1" }, () => {
      // A stray flag must never enable the dashboard on its own.
      expect(checkInternalAccess(new Request("https://x/internal"))).toBe("disabled");
    });
    withEnv({ INTERNAL_ADMIN_PASSWORD: "correct horse", INTERNAL_ENABLED: "0" }, () => {
      // …and it must never disable a correctly passworded deployment.
      const ok = btoa("owner:correct horse");
      expect(
        checkInternalAccess(
          new Request("https://x/internal", { headers: { authorization: `Basic ${ok}` } })
        )
      ).toBe("ok");
    });
  });

  test("configured: wrong or missing credentials are unauthorized", () => {
    withEnv({ INTERNAL_ADMIN_PASSWORD: "correct horse" }, () => {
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

  test("configured: the right password opens the dashboard (any username)", () => {
    const ok = btoa("owner:correct horse");
    withEnv({ INTERNAL_ADMIN_PASSWORD: "correct horse" }, () => {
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
      setup_fee_amount: 74900,
      maintenance_plan: "standard",
      maintenance_status: "None",
      maintenance_amount: 13900,
      extra_total: 248,
      extra_count: 2,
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
    expect(dto.setup_fee_amount).toBe(74900);
    expect(dto.maintenance_plan).toBe("standard");
    expect(dto.maintenance_amount).toBe(13900);
    // Two separate figures: recurring fee vs one-off extras.
    expect(dto.extra_work_total).toBe(248);
    expect(dto.extra_work_count).toBe(2);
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
    expect(a.setup_fee_amount).toBe(49900); // $499 pricing-ladder default
    expect(a.maintenance_plan).toBe("none");
    expect(a.maintenance_status).toBe("None");
    expect(a.maintenance_amount).toBe(12900); // Standard-tier default
    expect(a.extra_work_total).toBe(0);
    expect(a.extra_work_count).toBe(0);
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

  test("pricing ladder: $749 setup + Standard at $139 stores and displays exactly that", async () => {
    const id = Number(createdA.customer.id);
    const updated = await updateCustomer(id, {
      setupFeeAmount: 74900,
      maintenancePlan: "standard",
      maintenanceAmount: 13900,
    });
    expect(updated?.setup_fee_amount).toBe(74900);
    expect(updated?.maintenance_plan).toBe("standard");
    expect(updated?.maintenance_amount).toBe(13900);
    // Read back through a fresh fetch — what is stored is what displays.
    const reread = await getCustomerById(id);
    expect(reread?.setup_fee_amount).toBe(74900);
    expect(reread?.maintenance_plan).toBe("standard");
    expect(reread?.maintenance_amount).toBe(13900);
  });

  test("maintenance plans seed verbatim: three levels and the four rules", async () => {
    const plans = await listMaintenancePlans();
    expect(plans.map((p) => p.code)).toEqual(PLAN_SEED.map((p) => p.code));
    for (const seed of PLAN_SEED) {
      const stored = plans.find((p) => p.code === seed.code) as MaintenancePlanDTO;
      expect(stored.name).toBe(seed.name);
      expect(stored.monthly_amount_cents).toBe(seed.monthly_amount_cents);
      expect(stored.active).toBe(true);
      expect(stored.bullets).toEqual([...seed.bullets]);
    }
    const rules = await getServiceRules();
    expect(rules.rules).toEqual([...RULES_SEED]);
  });

  test("plans and rules are editable; edits are not clobbered by re-seeding", async () => {
    const before = await listMaintenancePlans();
    const originalStandard = before.find((p) => p.code === "standard") as MaintenancePlanDTO;
    try {
      const edited = await updateMaintenancePlan("standard", {
        monthlyAmountCents: 13900,
        bullets: ["Everything in Basic", "3 minor content changes monthly"],
      });
      expect(edited?.monthly_amount_cents).toBe(13900);
      expect(edited?.bullets).toEqual(["Everything in Basic", "3 minor content changes monthly"]);
      // A fresh ensure pass (what a new dashboard request runs) must not
      // overwrite the owner's edit with the seed.
      await ensureCustomersReady();
      const reread = await listMaintenancePlans();
      const standard = reread.find((p) => p.code === "standard") as MaintenancePlanDTO;
      expect(standard.bullets).toEqual(["Everything in Basic", "3 minor content changes monthly"]);
      expect(standard.monthly_amount_cents).toBe(13900);
      expect(standard.name).toBe(originalStandard.name);
    } finally {
      await updateMaintenancePlan("standard", {
        name: originalStandard.name,
        monthlyAmountCents: originalStandard.monthly_amount_cents,
        bullets: originalStandard.bullets,
      });
    }
    const rulesBefore = (await getServiceRules()).rules;
    try {
      await updateServiceRules([...RULES_SEED, "Test rule that is replaced on restore."]);
      const edited = (await getServiceRules()).rules;
      expect(edited).toHaveLength(RULES_SEED.length + 1);
      await ensureCustomersReady(); // re-seed must not overwrite edits
      expect((await getServiceRules()).rules).toHaveLength(RULES_SEED.length + 1);
    } finally {
      await updateServiceRules([...rulesBefore]);
    }
  });

  test("billable extras are tracked separately from the monthly fee", async () => {
    const id = Number(createdA.customer.id);
    const small = await createBillableWork({
      customerId: id,
      description: "Extra service call",
      amount: 4900,
      status: "Quoted",
      performedOn: "2026-11-30",
      notes: "Thermostat swap.",
    });
    expect(small).not.toBeNull();
    const big = await createBillableWork({
      customerId: id,
      description: "New page build",
      amount: 19900,
      status: "Approved",
    });
    expect(big).not.toBeNull();
    // Voided work is excluded from totals.
    await createBillableWork({
      customerId: id,
      description: "Cancelled job",
      amount: 9900,
      status: "Void",
    });
    const items = await listBillableWork(id);
    expect(items).toHaveLength(3);
    const total = items
      .filter((i) => i.status !== "Void")
      .reduce((sum, i) => sum + i.amount, 0);
    expect(total).toBe(24800); // $49 + $199 — apart from the $139 monthly
    const smallItem = items.find((i) => i.id === (small as BillableWorkDTO).id) as BillableWorkDTO;
    expect(smallItem.performed_on).toBe("2026-11-30");
    expect(smallItem.notes).toBe("Thermostat swap.");
    // Status changes flow through.
    const invoiced = await updateBillableWork(Number((big as BillableWorkDTO).id), {
      status: "Invoiced",
    });
    expect(invoiced?.status).toBe("Invoiced");
    // The customer list keeps the figures apart.
    const all = await listCustomers();
    const mine = all.find((c) => c.id === createdA.customer.id);
    expect(mine?.extra_work_total).toBe(24800);
    expect(mine?.extra_work_count).toBe(2);
    expect(mine?.maintenance_amount).toBe(13900); // monthly fee untouched
    // Unknown customer → null, never an orphan row.
    expect(await createBillableWork({ customerId: 99999999, description: "x" })).toBeNull();
    expect(await updateBillableWork(99999999, { status: "Paid" })).toBeNull();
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
    // Billable extras cascade with their customer — no orphaned rows.
    const orphanWork = (await sql()`
      select w.id from billable_work w
      left join customers c on c.id = w.customer_id
      where c.id is null`) as unknown as { id: number }[];
    expect(orphanWork).toHaveLength(0);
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

test("schema helpers exist", () => {
  expect(typeof ensureCustomersReady).toBe("function");
  expect(typeof listMaintenancePlans).toBe("function");
  expect(typeof getServiceRules).toBe("function");
  expect(typeof createBillableWork).toBe("function");
});
