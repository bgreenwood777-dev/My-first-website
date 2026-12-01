import { createFileRoute } from "@tanstack/react-router";

import type { BillableWorkDTO } from "~/types";
import { updateBillableWork, withInternalAccess } from "~/server/internal";

const MAX_BODY_BYTES = 32 * 1024;

const MAX_AMOUNT_CENTS = 1_000_000;
const LIMITS = {
  description: 200,
  notes: 500,
} as const;

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

function workId(params: { id: string } | undefined): number | null {
  const id = Number(params?.id ?? "");
  return Number.isInteger(id) && id > 0 ? id : null;
}

function badRequest(error: string): Response {
  return Response.json({ ok: false, error }, { status: 400 });
}

export const Route = createFileRoute("/api/internal/work/$id")({
  server: {
    handlers: {
      // Edit one billable extra: description, amount, status, date or notes.
      // Status changes ("Quoted" → … → "Paid", or "Void") are part of this.
      PATCH: ({ request, params }) =>
        withInternalAccess(request, async () => {
          const id = workId(params);
          if (!id) return badRequest("A valid work id is required.");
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

          const patch: {
            description?: string;
            amount?: number;
            status?: BillableWorkDTO["status"];
            performedOn?: string | null;
            notes?: string;
          } = {};
          const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
          if (has("description")) {
            if (typeof body.description !== "string" || body.description.trim() === "") {
              return badRequest("Please describe the work.");
            }
            patch.description = body.description.trim().slice(0, LIMITS.description);
          }
          if (has("amount")) {
            if (
              typeof body.amount !== "number" ||
              !Number.isInteger(body.amount) ||
              body.amount < 0 ||
              body.amount > MAX_AMOUNT_CENTS
            ) {
              return badRequest("Amount must be a non-negative whole number of cents.");
            }
            patch.amount = body.amount;
          }
          if (has("status")) {
            if (
              typeof body.status !== "string" ||
              !["Quoted", "Approved", "Invoiced", "Paid", "Void"].includes(body.status)
            ) {
              return badRequest("Unknown work status.");
            }
            patch.status = body.status as BillableWorkDTO["status"];
          }
          if (has("performedOn")) {
            if (body.performedOn === null || body.performedOn === "") {
              patch.performedOn = null;
            } else if (typeof body.performedOn === "string" && DATE_SHAPE.test(body.performedOn)) {
              patch.performedOn = body.performedOn;
            } else {
              return badRequest("Date must be YYYY-MM-DD or empty.");
            }
          }
          if (has("notes")) {
            if (typeof body.notes !== "string") return badRequest("Notes must be text.");
            patch.notes = body.notes.slice(0, LIMITS.notes);
          }
          if (Object.keys(patch).length === 0) return badRequest("Nothing to update.");

          try {
            const work = await updateBillableWork(id, patch);
            if (!work) return badRequest("Work item not found.");
            return Response.json({ ok: true, work });
          } catch (err) {
            console.error("PATCH /api/internal/work/$id failed:", err);
            return badRequest("Could not save the work. Please try again.");
          }
        }),
    },
  },
});
