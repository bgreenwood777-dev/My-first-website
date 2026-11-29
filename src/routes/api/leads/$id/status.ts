import { createFileRoute } from "@tanstack/react-router";

import {
  authenticateAdmin,
  updateLeadStatus,
  unauthorizedResponse,
} from "~/server/business";
import { LEAD_STATUSES, type LeadStatus } from "~/types";

const UUID_SHAPE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export const Route = createFileRoute("/api/leads/$id/status")({
  server: {
    handlers: {
      // Admin only: set a lead's status, one of the four, and return the lead.
      PATCH: async ({ request, params }) => {
        const business = await authenticateAdmin(request);
        if (!business) return unauthorizedResponse();

        const leadId = params.id;
        if (!UUID_SHAPE.test(leadId)) {
          return Response.json({ ok: false, error: "Lead not found." }, { status: 404 });
        }

        let status = "";
        try {
          const body = (await request.json()) as Record<string, unknown>;
          status = typeof body?.status === "string" ? body.status.trim() : "";
        } catch {
          status = "";
        }
        if (!(LEAD_STATUSES as readonly string[]).includes(status)) {
          return Response.json({ ok: false, error: "Invalid status." }, { status: 400 });
        }

        const lead = await updateLeadStatus(business.id, leadId, status as LeadStatus);
        if (!lead) {
          return Response.json({ ok: false, error: "Lead not found." }, { status: 404 });
        }
        return Response.json({ ok: true, lead });
      },
    },
  },
});
