/**
 * Shared string builders for the Monthly Maintenance & Support plans.
 *
 * The public /plans page and the /internal dashboard's plan block both render
 * every plan string through these pure functions, so the two can never drift:
 * one `maintenance_plans` row, one set of strings, on whichever page it shows.
 * Nothing here hardcodes the owner's copy — name, price and bullets all come
 * from the row (seeded verbatim from /home/team/shared/specs/
 * maintenance-plans.md and edited in the /internal dashboard).
 */
import type { MaintenancePlanDTO } from "~/types";

/** The fields of a plan row the copy is built from (seed rows satisfy it too). */
export type PlanCopySource = Pick<
  MaintenancePlanDTO,
  "name" | "monthly_amount_cents" | "bullets"
>;

const dollars = (cents: number): string =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(cents / 100);

/** "$129/month" — the dashboard's price format, now shared. */
export function formatPlanPrice(monthlyAmountCents: number): string {
  return `${dollars(monthlyAmountCents)}/month`;
}

/** "Standard — $129/month" — the plan's name and monthly price on one line. */
export function planHeading(plan: PlanCopySource): string {
  return `${plan.name} — ${formatPlanPrice(plan.monthly_amount_cents)}`;
}

/** The written scope, in order, straight from the row. */
export function planBulletLines(plan: PlanCopySource): string[] {
  return plan.bullets.map((bullet) => String(bullet));
}

/**
 * The strings the /internal dashboard's "Plan shown to this customer" block
 * renders for one plan: the name—price heading, then the written scope.
 */
export function dashboardPlanInfoStrings(plan: PlanCopySource): string[] {
  return [planHeading(plan), ...planBulletLines(plan)];
}

/**
 * The plan strings the public /plans page renders, in display order: for each
 * plan the name—price heading then its written scope, then the service rules.
 * The plan part is exactly every plan's dashboardPlanInfoStrings() in order.
 */
export function plansPageStrings(
  plans: readonly PlanCopySource[],
  rules: readonly string[]
): string[] {
  const strings: string[] = [];
  for (const plan of plans) strings.push(...dashboardPlanInfoStrings(plan));
  strings.push(...rules.map((rule) => String(rule)));
  return strings;
}
