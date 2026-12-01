import { createFileRoute } from "@tanstack/react-router";

import {
  createCustomer,
  isBusinessSlug,
  listCustomers,
  withInternalAccess,
} from "~/server/internal";

const MAX_BODY_BYTES = 32 * 1024;

// Field limits shared with the create form.
const LIMITS = {
  slug: 63,
  company: 120,
  contactName: 120,
  contactEmail: 200,
  contactPhone: 40,
  notes: 2000,
} as const;

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function str(value: unknown, limit: number): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function optionalStr(value: unknown, limit: number): string | null {
  const trimmed = str(value, limit);
  return trimmed === "" ? null : trimmed;
}

export const Route = createFileRoute("/api/internal/customers")({
  server: {
    handlers: {
      // List every customer project with its pipeline, fee and maintenance flags.
      GET: ({ request }) =>
        withInternalAccess(request, async () => {
          const customers = await listCustomers();
          return Response.json({ ok: true, customers });
        }),

      // Create a customer by duplicating the master template. The response
      // carries the fresh admin password exactly once; only its scrypt hash is
      // stored.
      POST: ({ request }) =>
        withInternalAccess(request, async () => {
          const raw = await request.text();
          if (raw.length > MAX_BODY_BYTES) {
            return Response.json({ ok: false, error: "Request body too large." }, { status: 413 });
          }
          let body: Record<string, unknown>;
          try {
            body = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            return Response.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
          }

          const slug = str(body.slug, LIMITS.slug).toLowerCase();
          const company = str(body.company, LIMITS.company);
          const contactEmail = optionalStr(body.contactEmail, LIMITS.contactEmail);

          const errors: Record<string, string> = {};
          if (!isBusinessSlug(slug)) {
            errors.slug = "Use 2–63 lowercase letters, digits or dashes (no leading dash).";
          } else if (slug === "summit") {
            errors.slug = "The master template cannot be re-created as a customer.";
          }
          if (!company) errors.company = "Please enter the company name.";
          if (contactEmail && !EMAIL_SHAPE.test(contactEmail)) {
            errors.contactEmail = "Please enter a valid email address.";
          }
          if (Object.keys(errors).length > 0) {
            return Response.json({ ok: false, error: Object.values(errors).join(" "), errors }, { status: 400 });
          }

          try {
            const result = await createCustomer({
              slug,
              company,
              contactName: optionalStr(body.contactName, LIMITS.contactName),
              contactEmail,
              contactPhone: optionalStr(body.contactPhone, LIMITS.contactPhone),
              notes: str(body.notes, LIMITS.notes),
            });
            return Response.json(
              {
                ok: true,
                customer: result.customer,
                adminUser: result.adminUser,
                adminPassword: result.adminPassword,
              },
              { status: 201 }
            );
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            const friendly = /already exists/.test(message)
              ? `A site with slug "${slug}" already exists.`
              : /not a valid business slug/.test(message)
                ? "That slug is not valid."
                : /not found/.test(message)
                  ? "The master template is not available in this deployment."
                  : "Could not create the customer. Please try again.";
            console.error("POST /api/internal/customers failed:", err);
            return Response.json({ ok: false, error: friendly }, { status: 400 });
          }
        }),
    },
  },
});
