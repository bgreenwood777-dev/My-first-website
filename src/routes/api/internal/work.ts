import { createFileRoute } from "@tanstack/react-router";

import {
  BILLABLE_STATUSES,
  type BillableStatus,
  type BillableWorkDTO,
} from "~/types";
import { createBillableWork, listBillableWork, withInternalAccess } from "~/server/internal";

const MAX_BODY_BYTES = 32 * 1024;

// One-off extras live on the published ladder ($49–$199); $10,000 is a hard
// ceiling, not the ladder.
const MAX_AMOUNT_CENTS = 1_000_000;
const LIMITS = {
  description: 200,
  notes: 500,
} as const;

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

function badRequest(error: string): Response {
  return Response.json({ ok: false, error }, { status: 400 });
}

function customerId(value: unknown): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function amountCents(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_AMOUNT_CENTS
    ? value
    : null;
}

function workStatus(value: unknown): BillableStatus | null {
  return typeof value === "string" && (BILLABLE_STATUSES as readonly string[]).includes(value)
    ? (value as BillableStatus)
    : null;
}

function performedDate(value: unknown): string | null | undefined {
  if (value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  return DATE_SHAPE.test(value) ? value : undefined;
}

/** Validates the shared POST/PATCH fields into a typed patch; null on error. */
function parseWorkFields(
  body: Record<string, unknown>
): { patch: { description?: string; amount?: number; status?: BillableStatus; performedOn?: string | null; notes?: string }; error?: string } {
  const patch: {
    description?: string;
    amount?: number;
    status?: BillableStatus;
    performedOn?: string | null;
    notes?: string;
  } = {};
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  if (has("description")) {
    if (typeof body.description !== "string" || body.description.trim() === "") {
      return { patch, error: "Please describe the work." };
    }
    patch.description = body.description.trim().slice(0, LIMITS.description);
  }
  if (has("amount")) {
    const cents = amountCents(body.amount);
    if (cents === null) {
      return { patch, error: "Amount must be a non-negative whole number of cents." };
    }
    patch.amount = cents;
  }
  if (has("status")) {
    const status = workStatus(body.status);
    if (!status) return { patch, error: "Unknown work status." };
    patch.status = status;
  }
  if (has("performedOn")) {
    const date = performedDate(body.performedOn);
    if (date === undefined) {
      return { patch, error: "Date must be YYYY-MM-DD or empty." };
    }
    patch.performedOn = date;
  }
  if (has("notes")) {
    if (typeof body.notes !== "string") return { patch, error: "Notes must be text." };
    patch.notes = body.notes.slice(0, LIMITS.notes);
  }
  return { patch };
}

export const Route = createFileRoute("/api/internal/work")({
  server: {
    handlers: {
      // One customer's billable extras — a separate figure from the monthly fee.
      GET: ({ request }) =>
        withInternalAccess(request, async () => {
          const url = new URL(request.url);
          const id = customerId(url.searchParams.get("customerId"));
          if (!id) return badRequest("A valid customerId is required.");
          const work: BillableWorkDTO[] = await listBillableWork(id);
          return Response.json({ ok: true, work });
        }),

      // Record one billable extra against a customer.
      POST: ({ request }) =>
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
          const id = customerId(body.customerId);
          if (!id) return badRequest("A valid customerId is required.");
          const { patch, error } = parseWorkFields(body);
          if (error) return badRequest(error);
          if (patch.description === undefined) return badRequest("Please describe the work.");

          try {
            const work = await createBillableWork({
              customerId: id,
              description: patch.description,
              amount: patch.amount,
              status: patch.status,
              performedOn: patch.performedOn ?? null,
              notes: patch.notes ?? "",
            });
            if (!work) return badRequest("Customer not found.");
            return Response.json({ ok: true, work }, { status: 201 });
          } catch (err) {
            console.error("POST /api/internal/work failed:", err);
            return badRequest("Could not record the work. Please try again.");
          }
        }),
    },
  },
});
