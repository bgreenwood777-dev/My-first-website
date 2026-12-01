import { createFileRoute } from "@tanstack/react-router";

import {
  getServiceRules,
  listMaintenancePlans,
  updateMaintenancePlan,
  updateServiceRules,
  withInternalAccess,
} from "~/server/internal";

const MAX_BODY_BYTES = 32 * 1024;

// Editable copy limits: prices stay inside (or near) the published ladder, and
// the bullet copy stays short enough to render beside the plan selector.
const MAX_NAME_CHARS = 60;
const MAX_BULLET_CHARS = 300;
const MAX_BULLETS = 20;
const MAX_AMOUNT_CENTS = 1_000_000; // $10,000/month ceiling; ladder is $99–$149

function badRequest(error: string): Response {
  return Response.json({ ok: false, error }, { status: 400 });
}

/** A string array (one entry per line in the editor), trimmed and bounded. */
function stringList(value: unknown, maxItems: number, maxChars: number): string[] | null {
  if (!Array.isArray(value)) return null;
  const list: string[] = [];
  for (const item of value.slice(0, maxItems)) {
    if (typeof item !== "string") return null;
    const trimmed = item.trim().slice(0, maxChars);
    if (trimmed === "") return null;
    list.push(trimmed);
  }
  return list;
}

function integerAmount(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_AMOUNT_CENTS
    ? value
    : null;
}

export const Route = createFileRoute("/api/internal/plans")({
  server: {
    handlers: {
      // The three service levels with their verbatim written scope, plus the
      // service-rules block — everything the dashboard renders and edits.
      GET: ({ request }) =>
        withInternalAccess(request, async () => {
          const [plans, rules] = await Promise.all([listMaintenancePlans(), getServiceRules()]);
          return Response.json({ ok: true, plans, rules: rules.rules });
        }),

      // Edit one plan (by `code`) or replace the rules block. The response
      // always carries the full plans+rules state so the UI re-renders verbatim.
      PATCH: ({ request }) =>
        withInternalAccess(request, async () => {
          const raw = await request.text();
          if (raw.length > MAX_BODY_BYTES) {
            return badRequest("Request body too large.");
          }
          let body: Record<string, unknown>;
          try {
            body = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            return badRequest("Invalid JSON body.");
          }

          const hasRules = Object.prototype.hasOwnProperty.call(body, "rules");
          const hasPlan = typeof body.code === "string" && body.code !== "";
          if (!hasRules && !hasPlan) {
            return badRequest("Nothing to update.");
          }

          try {
            if (hasRules) {
              const rules = stringList(body.rules, 10, MAX_BULLET_CHARS);
              if (rules === null) {
                return badRequest("Rules must be a non-empty list of short text lines.");
              }
              await updateServiceRules(rules);
            }
            if (hasPlan) {
              const patch: {
                name?: string;
                monthlyAmountCents?: number;
                bullets?: string[];
              } = {};
              if (Object.prototype.hasOwnProperty.call(body, "name")) {
                if (typeof body.name !== "string" || body.name.trim() === "") {
                  return badRequest("Plan name cannot be empty.");
                }
                patch.name = body.name.trim().slice(0, MAX_NAME_CHARS);
              }
              if (Object.prototype.hasOwnProperty.call(body, "monthlyAmountCents")) {
                const cents = integerAmount(body.monthlyAmountCents);
                if (cents === null) {
                  return badRequest("Monthly price must be a non-negative whole number of cents.");
                }
                patch.monthlyAmountCents = cents;
              }
              if (Object.prototype.hasOwnProperty.call(body, "bullets")) {
                const bullets = stringList(body.bullets, MAX_BULLETS, MAX_BULLET_CHARS);
                if (bullets === null) {
                  return badRequest("Bullets must be a non-empty list of short text lines.");
                }
                patch.bullets = bullets;
              }
              const updated = await updateMaintenancePlan(body.code as string, patch);
              if (!updated) return badRequest("Unknown plan.");
            }
          } catch (err) {
            console.error("PATCH /api/internal/plans failed:", err);
            return badRequest("Could not save the plans. Please try again.");
          }

          const [plans, rules] = await Promise.all([listMaintenancePlans(), getServiceRules()]);
          return Response.json({ ok: true, plans, rules: rules.rules });
        }),
    },
  },
});
