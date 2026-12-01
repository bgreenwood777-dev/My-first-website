import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { useEffect } from "react";

import { planBulletLines, planHeading } from "~/components/planStrings";
import { getPublicSiteConfig } from "~/server/business";
import { getServiceRules, listMaintenancePlans } from "~/server/internal";

/**
 * The public plans page (master site) — the seller's offer to HVAC contractors
 * who buy website setup and Monthly Maintenance & Support from Britney's Web
 * Design. It is not a homeowner maintenance offer.
 *
 * Everything the buyer must see comes from the same `maintenance_plans` rows
 * the /internal dashboard edits: the three service levels with their written
 * scope beside the prices, and the four service rules as fully visible text —
 * never a footnote or tooltip. Labelling stays "Monthly Maintenance &
 * Support"; the fee is never sold as hosting. Demo-labelled like the rest of
 * the master site while the template is in demo mode.
 */
const loadPlansPage = createServerFn().handler(async () => {
  const [allPlans, rules, site] = await Promise.all([
    listMaintenancePlans(),
    getServiceRules(),
    getPublicSiteConfig(),
  ]);
  return {
    plans: allPlans.filter((plan) => plan.active),
    rules: rules.rules,
    demoMode: site.demoMode,
  };
});

export const Route = createFileRoute("/plans")({
  loader: () => loadPlansPage(),
  component: PlansPage,
  errorComponent: ({ error }) => {
    console.error("Plans page failed to render:", error);
    return (
      <p
        style={{
          background: "#dc2626",
          color: "#fff",
          padding: "10px 16px",
          margin: 0,
          textAlign: "center",
        }}
      >
        Could not load the plans. Please refresh.
      </p>
    );
  },
});

function PlansPage() {
  const { plans, rules, demoMode } = Route.useLoaderData();
  useEffect(() => {
    document.title = "Monthly Maintenance & Support plans";
  }, []);
  return (
    <div>
      {demoMode && (
        <div className="demo-banner">Demo website — sample business configuration.</div>
      )}

      <main className="container plans-main">
        <header className="plans-head">
          <p className="plans-kicker">Britney&apos;s Web Design — for HVAC contractors</p>
          <h1>Monthly Maintenance &amp; Support plans</h1>
          <p className="plans-intro">
            Your website, built and looked after month after month. The one-time setup
            gets your site live; one of the three flat monthly levels below keeps it
            running. The written scope beside each price is exactly what that level
            covers.
          </p>
        </header>

        <div className="plan-cards">
          {plans.map((plan) => (
            <article className="plan-card" key={plan.code}>
              {/* The heading is the same string the dashboard's plan block
                  renders ("Basic — $99/month") — one source, no drift. */}
              <h2 className="plan-card-name">{planHeading(plan)}</h2>
              <ul className="plan-bullets">
                {planBulletLines(plan).map((bullet, index) => (
                  <li key={index}>{bullet}</li>
                ))}
              </ul>
            </article>
          ))}
          {plans.length === 0 && (
            <p className="admin-note">No service levels are published right now.</p>
          )}
        </div>

        <section className="rules-card" aria-labelledby="service-rules">
          <h2 id="service-rules">Service rules</h2>
          <ul className="rules-list">
            {rules.map((rule, index) => (
              <li key={index}>{rule}</li>
            ))}
          </ul>
        </section>

        {demoMode && (
          <p className="plans-demo-note">
            Demo website — content shown for demonstration purposes.
          </p>
        )}
      </main>
    </div>
  );
}
