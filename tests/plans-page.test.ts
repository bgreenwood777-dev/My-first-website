/**
 * /plans page strings (`bun test`).
 *
 * The public /plans page and the /internal dashboard render their plan copy
 * through one shared set of pure builders (~/components/planStrings), so the
 * two can never drift. These tests pin the copy to the owner's canonical
 * wording (maintenance-plans.md, seeded verbatim into maintenance_plans) and,
 * with a database, prove the rendered strings follow the rows the dashboard
 * edits — nothing hardcoded.
 */
import { describe, expect, test } from "bun:test";

import {
  dashboardPlanInfoStrings,
  formatPlanPrice,
  planHeading,
  plansPageStrings,
  type PlanCopySource,
} from "~/components/planStrings";
import {
  getServiceRules,
  listMaintenancePlans,
  PLAN_SEED,
  RULES_SEED,
  updateMaintenancePlan,
  type MaintenancePlanDTO,
} from "~/server/internal";

const seeds: PlanCopySource[] = PLAN_SEED.map((plan) => ({
  name: plan.name,
  monthly_amount_cents: plan.monthly_amount_cents,
  bullets: [...plan.bullets],
}));

describe("plan strings (shared by /plans and the dashboard)", () => {
  test("prices render as $99/$129/$149 per month", () => {
    expect(formatPlanPrice(9900)).toBe("$99/month");
    expect(formatPlanPrice(12900)).toBe("$129/month");
    expect(formatPlanPrice(14900)).toBe("$149/month");
  });

  test("each level renders name, price and written scope verbatim from the row", () => {
    expect(plansPageStrings(seeds, [])).toEqual([
      "Basic — $99/month",
      "Monthly uptime check",
      "Contact form testing",
      "Applicable security/software updates",
      "1 minor content change monthly",
      "Email support within 2 business days",
      "Standard — $129/month",
      "Everything in Basic",
      "3 minor content changes monthly",
      "Priority email support within 1 business day",
      "Monthly website functionality check",
      "Premium — $149/month",
      "Everything in Standard",
      "5 minor content changes monthly",
      "Same-business-day response during business hours",
      "Monthly website performance report",
      "Priority troubleshooting",
    ]);
  });

  test("the page and the dashboard render identical plan strings", () => {
    const dashboard = seeds.flatMap((plan) => dashboardPlanInfoStrings(plan));
    const page = plansPageStrings(seeds, RULES_SEED);
    expect(page.slice(0, dashboard.length)).toEqual(dashboard);
  });

  test("the four service rules are part of the page strings, in full and in order", () => {
    const page = plansPageStrings(seeds, RULES_SEED);
    expect(page.slice(page.length - RULES_SEED.length)).toEqual([...RULES_SEED]);
  });
});

// ---- Database: the strings follow the rows the dashboard edits ---------------

const dbTests = process.env.DATABASE_URL ? describe : describe.skip;

// "premium" is used here (not "standard") so this never races the plans-edit
// test in internal.test.ts, which restores Standard afterwards.
dbTests("plans strings follow the maintenance_plans rows", () => {
  test("page and dashboard strings come from the stored rows, and an edit moves both", async () => {
    const before = await listMaintenancePlans();
    const rules = (await getServiceRules()).rules;
    const premium = before.find((plan) => plan.code === "premium") as MaintenancePlanDTO;

    // The rendered strings are the stored copy — rules, name, price, bullets.
    const page = plansPageStrings(before, rules);
    expect(page.slice(page.length - rules.length)).toEqual(rules);
    expect(page).toContain(planHeading(premium));
    for (const bullet of premium.bullets) expect(page).toContain(bullet);

    try {
      // An owner edit in the dashboard changes price, name and scope…
      await updateMaintenancePlan("premium", {
        name: "Premium Care",
        monthlyAmountCents: 15900,
        bullets: ["Everything in Standard", "5 minor content changes monthly"],
      });
      const after = await listMaintenancePlans();
      const edited = after.find((plan) => plan.code === "premium") as MaintenancePlanDTO;
      // …and both renderers move with the row — no hardcoded copy anywhere.
      expect(planHeading(edited)).toBe("Premium Care — $159/month");
      expect(dashboardPlanInfoStrings(edited)).toEqual([
        "Premium Care — $159/month",
        "Everything in Standard",
        "5 minor content changes monthly",
      ]);
      const editedPage = plansPageStrings(after, rules);
      expect(editedPage).toContain("Premium Care — $159/month");
      expect(editedPage.slice(0, editedPage.length - rules.length)).toEqual(
        after.flatMap((plan) => dashboardPlanInfoStrings(plan))
      );
    } finally {
      await updateMaintenancePlan("premium", {
        name: premium.name,
        monthlyAmountCents: premium.monthly_amount_cents,
        bullets: [...premium.bullets],
      });
    }
    const restored = await listMaintenancePlans();
    expect(plansPageStrings(restored, rules)).toContain(planHeading(premium));
  });
});
