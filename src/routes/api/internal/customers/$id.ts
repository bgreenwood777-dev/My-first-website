import { createFileRoute } from "@tanstack/react-router";

import {
  MAINTENANCE_STATUSES,
  PLAN_CODES,
  PROJECT_STATUSES,
  SETUP_FEE_STATUSES,
  type BillableWorkDTO,
  type CustomerDTO,
  type CustomerPreview,
  type MaintenanceStatus,
  type PlanCode,
  type ProjectStatus,
  type SetupFeeStatus,
} from "~/types";
import {
  getCustomerById,
  getCustomerPreview,
  listBillableWork,
  updateCustomer,
  updateCustomerBusiness,
  withInternalAccess,
  type BusinessPatch,
  type CustomerPatch,
} from "~/server/internal";

const MAX_BODY_BYTES = 32 * 1024;

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function customerId(params: { id: string } | undefined): number | null {
  const raw = params?.id ?? "";
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function badRequest(error: string): Response {
  return Response.json({ ok: false, error }, { status: 400 });
}

function notFound(): Response {
  return Response.json({ ok: false, error: "Customer not found." }, { status: 404 });
}

function applyCustomerPatch(body: Record<string, unknown>, patch: CustomerPatch): string | null {
  const c = (typeof body.customer === "object" && body.customer !== null
    ? body.customer
    : {}) as Record<string, unknown>;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(c, key);
  const status = (value: unknown, allowed: readonly string[]): string | null =>
    typeof value === "string" && (allowed as readonly string[]).includes(value) ? value : null;
  const amount = (value: unknown): number | null =>
    typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100_000_000
      ? value
      : null;
  const optionalText = (value: unknown, limit: number): string | null => {
    if (value === null) return null;
    if (typeof value !== "string") return undefined as unknown as string;
    const trimmed = value.trim().slice(0, limit);
    return trimmed === "" ? null : trimmed;
  };

  if (has("company")) {
    const v = typeof c.company === "string" ? c.company.trim().slice(0, 120) : "";
    if (!v) return "Company cannot be empty.";
    patch.company = v;
  }
  if (has("contactName")) patch.contactName = optionalText(c.contactName, 120);
  if (has("contactEmail")) {
    const v = optionalText(c.contactEmail, 200);
    if (v && !EMAIL_SHAPE.test(v)) return "Please enter a valid contact email address.";
    patch.contactEmail = v;
  }
  if (has("contactPhone")) patch.contactPhone = optionalText(c.contactPhone, 40);
  if (has("projectStatus")) {
    const v = status(c.projectStatus, PROJECT_STATUSES);
    if (!v) return "Unknown project status.";
    patch.projectStatus = v as ProjectStatus;
  }
  if (has("setupFeeStatus")) {
    const v = status(c.setupFeeStatus, SETUP_FEE_STATUSES);
    if (!v) return "Unknown setup fee status.";
    patch.setupFeeStatus = v as SetupFeeStatus;
  }
  if (has("setupFeeAmount")) {
    const v = amount(c.setupFeeAmount);
    if (v === null) return "Setup fee must be a non-negative whole number of cents.";
    patch.setupFeeAmount = v;
  }
  if (has("maintenancePlan")) {
    // Stored as the maintenance_plans code ('none'|'basic'|…); the selector
    // sends the lowercase code directly.
    const v = typeof c.maintenancePlan === "string" ? c.maintenancePlan.toLowerCase() : "";
    if (!(PLAN_CODES as readonly string[]).includes(v)) return "Unknown support plan.";
    patch.maintenancePlan = v as PlanCode;
  }
  if (has("maintenanceStatus")) {
    const v = status(c.maintenanceStatus, MAINTENANCE_STATUSES);
    if (!v) return "Unknown maintenance status.";
    patch.maintenanceStatus = v as MaintenanceStatus;
  }
  if (has("maintenanceAmount")) {
    const v = amount(c.maintenanceAmount);
    if (v === null) return "Maintenance must be a non-negative whole number of cents.";
    patch.maintenanceAmount = v;
  }
  if (has("notes")) {
    if (typeof c.notes !== "string") return "Notes must be text.";
    patch.notes = c.notes.slice(0, 2000);
  }
  return null;
}

const BUSINESS_FIELDS = [
  "name",
  "short_name",
  "tagline",
  "hero_headline",
  "hero_subhead",
  "phone_display",
  "phone_href",
  "email",
] as const;

function applyBusinessPatch(body: Record<string, unknown>, patch: BusinessPatch): string | null {
  const b = (typeof body.business === "object" && body.business !== null
    ? body.business
    : {}) as Record<string, unknown>;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(b, key);
  const optionalText = (value: unknown, limit: number): string | null | undefined => {
    if (value === null) return null;
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim().slice(0, limit);
    return trimmed === "" ? null : trimmed;
  };

  for (const field of BUSINESS_FIELDS) {
    if (!has(field)) continue;
    const limit = field === "name" ? 120 : field === "phone_href" ? 60 : field === "phone_display" || field === "short_name" ? 60 : 400;
    const v = optionalText(b[field], limit);
    if (v === undefined) return `${field} must be text or null.`;
    if (field === "email" && v && !EMAIL_SHAPE.test(v)) {
      return "Please enter a valid email address.";
    }
    (patch as Record<string, unknown>)[field] = v;
  }
  if (has("name") && (typeof patch.name !== "string" || patch.name.trim() === "")) {
    return "Business name cannot be empty.";
  }
  return null;
}

export const Route = createFileRoute("/api/internal/customers/$id")({
  server: {
    handlers: {
      // One customer, plus the public site config used by the inline preview
      // and this customer's billable extras. Never includes credentials or leads.
      GET: ({ request, params }) =>
        withInternalAccess(request, async () => {
          const id = customerId(params);
          if (!id) return notFound();
          const customer = await getCustomerById(id);
          if (!customer) return notFound();
          const [preview, work] = (await Promise.all([
            getCustomerPreview(id),
            listBillableWork(id),
          ])) as [CustomerPreview | null, BillableWorkDTO[]];
          return Response.json({ ok: true, customer, preview, work });
        }),

      // Partial update: the `customer` part edits the project row, the
      // `business` part edits the linked site's public identity fields.
      PATCH: ({ request, params }) =>
        withInternalAccess(request, async () => {
          const id = customerId(params);
          if (!id) return notFound();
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

          const customerPatch: CustomerPatch = {};
          const businessPatch: BusinessPatch = {};
          const hasCustomer = Object.prototype.hasOwnProperty.call(body, "customer");
          const hasBusiness = Object.prototype.hasOwnProperty.call(body, "business");
          if (!hasCustomer && !hasBusiness) {
            return badRequest("Nothing to update.");
          }
          if (hasCustomer) {
            const error = applyCustomerPatch(body, customerPatch);
            if (error) return badRequest(error);
          }
          if (hasBusiness) {
            const error = applyBusinessPatch(body, businessPatch);
            if (error) return badRequest(error);
          }

          try {
            let customer: CustomerDTO | null = null;
            if (hasCustomer) customer = await updateCustomer(id, customerPatch);
            if (hasBusiness) customer = await updateCustomerBusiness(id, businessPatch);
            if (!customer) return notFound();
            return Response.json({ ok: true, customer });
          } catch (err) {
            console.error("PATCH /api/internal/customers/$id failed:", err);
            return badRequest("Could not save changes. Please try again.");
          }
        }),
    },
  },
});
