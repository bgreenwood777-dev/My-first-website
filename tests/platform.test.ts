/**
 * Phase 1 platform tests (`bun test`).
 *
 * Pure unit tests always run. Database tests (business duplication + lead
 * isolation) run only when DATABASE_URL is set, use throwaway `qa-iso…`
 * businesses and clean up after themselves — the master template's row and
 * its leads are never modified.
 *
 * The headline guarantee they prove: business A's admin credentials cannot
 * read business B's leads, and duplicating a business copies no leads.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { sql } from "~/db";
import {
  DEFAULT_BUSINESS_SLUG,
  assertLaunchSafe,
  authenticateAdmin,
  authenticateBusiness,
  duplicateBusiness,
  getBusiness,
  getBusinessSlug,
  hashPassword,
  insertLead,
  isBusinessSlug,
  listLeads,
  toPublicConfig,
  toSiteConfig,
  updateLeadStatus,
  verifyPassword,
  type BusinessRow,
  type DuplicateBusinessResult,
} from "~/server/business";
import type { SiteConfig } from "~/types";

// ---- Unit tests (no database) ---------------------------------------------

describe("business slug", () => {
  test("accepts lowercase hyphenated slugs", () => {
    expect(isBusinessSlug("summit")).toBe(true);
    expect(isBusinessSlug("acme-heating")).toBe(true);
    expect(isBusinessSlug("ab")).toBe(true);
  });

  test("rejects malformed slugs", () => {
    expect(isBusinessSlug("")).toBe(false);
    expect(isBusinessSlug("a")).toBe(false);
    expect(isBusinessSlug("UPPER")).toBe(false);
    expect(isBusinessSlug("-abc")).toBe(false);
    expect(isBusinessSlug("has_space")).toBe(false);
    expect(isBusinessSlug("x".repeat(63))).toBe(true);
    expect(isBusinessSlug("x".repeat(64))).toBe(false);
  });

  test("getBusinessSlug honours BUSINESS_SLUG from the environment", () => {
    const original = process.env.BUSINESS_SLUG;
    try {
      delete process.env.BUSINESS_SLUG;
      expect(getBusinessSlug()).toBe(DEFAULT_BUSINESS_SLUG);
      expect(getBusinessSlug()).toBe("summit");
      process.env.BUSINESS_SLUG = "acme-heating";
      expect(getBusinessSlug()).toBe("acme-heating");
      process.env.BUSINESS_SLUG = "Not A Slug";
      expect(getBusinessSlug()).toBe(DEFAULT_BUSINESS_SLUG);
    } finally {
      if (original === undefined) delete process.env.BUSINESS_SLUG;
      else process.env.BUSINESS_SLUG = original;
    }
  });
});

describe("admin password hashing", () => {
  test("scrypt hash verifies its own password only", () => {
    const hash = hashPassword("correct horse battery staple");
    expect(verifyPassword(hash, "correct horse battery staple")).toBe(true);
    expect(verifyPassword(hash, "wrong password")).toBe(false);
    expect(verifyPassword(null, "anything")).toBe(false);
    expect(verifyPassword("not-a-scrypt-hash", "anything")).toBe(false);
  });

  test("two hashes of the same password differ (per-hash salt)", () => {
    expect(hashPassword("same")).not.toBe(hashPassword("same"));
  });
});

describe("launch guard", () => {
  function realConfig(overrides: Partial<SiteConfig> = {}): SiteConfig {
    return {
      name: "Acme Heating & Air",
      shortName: "Acme",
      tagline: "Test tagline.",
      hero: { headline: "Fast, fair HVAC fixes", subhead: "Serving the metro area." },
      phoneDisplay: "+1 (303) 555-0100",
      phoneHref: "tel:+13035550100",
      email: "front@acmeheating.net",
      serviceAreas: ["Denver"],
      services: [{ title: "AC Repair", blurb: "Quick fixes." }],
      trust: [{ label: "Licensed & Insured" }],
      testimonials: [{ quote: "Great work.", name: "Jo D.", city: "Denver" }],
      colors: { primary: "#0f4c81", accent: "#f59e0b" },
      demoMode: false,
      testimonialsAreSamples: false,
      logoUrl: null,
      media: { gallery: [] },
      content: { faq: [], serviceDetails: {} },
      templateVersion: "v1",
      status: "live",
      ...overrides,
    };
  }

  test("clean real-mode config launches", () => {
    expect(() => assertLaunchSafe(realConfig())).not.toThrow();
  });

  test("demo mode always serves, placeholder or not", () => {
    expect(() =>
      assertLaunchSafe(realConfig({ demoMode: true, logoUrl: "https://placehold.co/600x200" }))
    ).not.toThrow();
  });

  test("placeholder logo blocks real mode", () => {
    expect(() => assertLaunchSafe(realConfig({ logoUrl: "https://placehold.co/600x200" })))
      .toThrow(/logo/);
  });

  test("placeholder hero photo blocks real mode", () => {
    expect(() =>
      assertLaunchSafe(realConfig({ media: { hero: "https://via.placeholder.com/1200", gallery: [] } }))
    ).toThrow(/media\.hero/);
  });

  test("placeholder gallery photo blocks real mode", () => {
    expect(() =>
      assertLaunchSafe(realConfig({ media: { gallery: ["https://example.com/crew.jpg"] } }))
    ).toThrow(/gallery/);
  });

  test("placeholder about copy blocks real mode", () => {
    expect(() =>
      assertLaunchSafe(realConfig({ content: { about: "TODO: write about us", faq: [], serviceDetails: {} } }))
    ).toThrow(/content\.about/);
  });

  test("placeholder FAQ and service detail copy block real mode", () => {
    expect(() =>
      assertLaunchSafe(
        realConfig({
          content: {
            faq: [{ q: "Do you offer financing?", a: "[insert answer]" }],
            serviceDetails: { "AC Repair": "Lorem ipsum dolor sit amet." },
          },
        })
      )
    ).toThrow(/LAUNCH_GUARD/);
  });
});

// ---- Database tests (duplication + isolation) ------------------------------

const RUN = `qa-iso${Date.now().toString(36).slice(-8)}`;
const slugA = `${RUN}a`;
const slugB = `${RUN}b`;

let summitBefore: BusinessRow;
let summitLeadsBefore: number;
let businessA: DuplicateBusinessResult;

const dbTests = process.env.DATABASE_URL ? describe : describe.skip;

dbTests("business duplication + lead isolation", () => {
  beforeAll(async () => {
    // Remove leftovers from any earlier interrupted run.
    await sql()`delete from businesses where slug like 'qa-iso%'`;

    summitBefore = await getBusiness();
    summitLeadsBefore = (await listLeads(summitBefore.id)).length;

    businessA = await duplicateBusiness("summit", slugA);
    await duplicateBusiness(slugA, slugB);
  });

  test("duplicate copies the source config into a new demo/draft row", () => {
    const a = businessA.business;
    expect(a.slug).toBe(slugA);
    expect(a.name).toBe(summitBefore.name);
    expect(a.short_name).toBe(summitBefore.short_name);
    expect(a.colors).toEqual(summitBefore.colors);
    expect(a.media).toEqual(summitBefore.media);
    expect(a.content).toEqual(summitBefore.content);
    expect(a.demo_mode).toBe(true);
    expect(a.status).toBe("draft");
    expect(a.template_version).toBe("v1");
  });

  test("duplicate gets a fresh admin password — source credentials do not open it", () => {
    const a = businessA.business;
    expect(a.admin_password_hash).not.toBe(summitBefore.admin_password_hash);
    expect(verifyPassword(a.admin_password_hash, businessA.adminPassword)).toBe(true);
    expect(verifyPassword(summitBefore.admin_password_hash, businessA.adminPassword)).toBe(false);
  });

  test("duplicating a business copies NO leads", async () => {
    const rowsB = (await sql()`select id from businesses where slug = ${slugB}`) as BusinessRow[];
    expect(rowsB).toHaveLength(1);
    expect(await listLeads(rowsB[0].id)).toHaveLength(0);
    // The master's own leads are untouched.
    expect((await listLeads(summitBefore.id)).length).toBe(summitLeadsBefore);
  });

  test("business A's credentials cannot read business B's leads", async () => {
    const rowsB = (await sql()`select * from businesses where slug = ${slugB}`) as BusinessRow[];
    const leadId = await insertLead(businessA.business.id, {
      name: "Isolation Test Lead",
      phone: "555 010 9000",
      email: "isolation-test@example.com",
      address: "9 Test Way",
      service: "AC Repair",
    });

    const reqA = basicAuthRequest(`${businessA.adminUser}:${businessA.adminPassword}`);
    // A's credentials open A's own leads…
    expect(await authenticateBusiness(reqA, businessA.business)).toBe(true);
    expect(await listLeads(businessA.business.id)).toHaveLength(1);
    // …and nothing else: not B's row, not the master's row.
    expect(await authenticateBusiness(reqA, rowsB[0])).toBe(false);
    expect(await authenticateBusiness(reqA, summitBefore)).toBe(false);
    expect(await listLeads(rowsB[0].id)).toHaveLength(0);
    // This deployment serves the master — A's credentials get a 401 there.
    expect(await authenticateAdmin(reqA)).toBeNull();
    // B's business_id cannot reach A's lead either, in either direction.
    expect(await updateLeadStatus(rowsB[0].id, leadId, "Contacted")).toBeNull();
    expect(await updateLeadStatus(businessA.business.id, leadId, "Contacted")).not.toBeNull();
    expect((await listLeads(rowsB[0].id)).every((l) => l.id !== leadId)).toBe(true);
  });

  test("/api/config keeps its exact shape and values for the master", async () => {
    const row = await getBusiness();
    const pub = toPublicConfig(row);
    expect(Object.keys(pub).sort()).toEqual([
      "colors",
      "demoMode",
      "email",
      "hero",
      "name",
      "phoneDisplay",
      "phoneHref",
      "serviceAreas",
      "services",
      "shortName",
      "tagline",
      "testimonials",
      "testimonialsAreSamples",
      "trust",
    ]);
    expect(pub.name).toBe("Summit Heating & Air");
    expect(pub.phoneDisplay).toBe("(555) 013-7200");
    expect(pub.hero.headline).toBe("Heating & Air Comfort, Done Right the First Time");
    expect(pub.colors).toEqual({ primary: "#0f4c81", accent: "#f59e0b" });
    expect(pub.services).toHaveLength(5);
    expect(pub.testimonials).toHaveLength(3);
    expect(pub.demoMode).toBe(true);
    expect(pub.testimonialsAreSamples).toBe(true);

    const site = toSiteConfig(row);
    expect(site.logoUrl).toBeNull();
    expect(site.media).toEqual({ hero: null, gallery: [], about: null });
    expect(site.content).toEqual({
      about: null,
      faq: [],
      cta: { primary: null },
      footerText: null,
      serviceDetails: {},
    });
    expect(site.templateVersion).toBe("v1");
    expect(site.status).toBe("demo");
  });

  test("cleanup removes the test businesses and leaves the master intact", async () => {
    await sql()`delete from businesses where slug in (${slugA}, ${slugB})`;
    expect(await authenticateAdmin(unauthorizedStyleRequest())).toBeNull();

    const master = (await sql()`select * from businesses where slug = 'summit'`) as BusinessRow[];
    expect(master).toHaveLength(1);
    expect((await listLeads(master[0].id)).length).toBe(summitLeadsBefore);
    const leftover = (await sql()`select id from businesses where slug like 'qa-iso%'`) as {
      id: number;
    }[];
    expect(leftover).toHaveLength(0);
  });

  afterAll(async () => {
    // Safety net in case an assertion above failed mid-way.
    await sql()`delete from businesses where slug like 'qa-iso%'`;
  });
});

function basicAuthRequest(credentials: string): Request {
  return new Request("https://internal.test/api/leads", {
    headers: { authorization: `Basic ${btoa(credentials)}` },
  });
}

function unauthorizedStyleRequest(): Request {
  return new Request("https://internal.test/api/leads", {
    headers: { authorization: "Basic cmFuZG9tOnJhbmRvbQ==" },
  });
}
