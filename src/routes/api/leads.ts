import { createFileRoute } from "@tanstack/react-router";

import {
  authenticateAdmin,
  getBusiness,
  insertLead,
  listLeads,
  toPublicConfig,
  assertLaunchSafe,
  unauthorizedResponse,
} from "~/server/business";

const MAX_BODY_BYTES = 32 * 1024;

const FIELD_LIMITS = {
  name: 120,
  phone: 40,
  email: 200,
  address: 300,
  service: 60,
} as const;

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validPhone(value: string): boolean {
  return value.replace(/\D/g, "").length >= 7;
}

// ---- In-memory per-IP rate limit (~10 POSTs per minute) -------------------

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 10;
const rateHits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (rateHits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (hits.length >= RATE_MAX) {
    rateHits.set(ip, hits);
    return true;
  }
  hits.push(now);
  rateHits.set(ip, hits);
  if (rateHits.size > 5000) {
    for (const [key, times] of rateHits) {
      if (times.every((t) => now - t >= RATE_WINDOW_MS)) rateHits.delete(key);
    }
  }
  return false;
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip") ?? "local";
}

export const Route = createFileRoute("/api/leads")({
  server: {
    handlers: {
      // Admin only: list leads, newest first, scoped to the business.
      GET: async ({ request }) => {
        const business = await authenticateAdmin(request);
        if (!business) return unauthorizedResponse();
        const leads = await listLeads(business.id);
        return Response.json({ ok: true, leads });
      },

      // Public: create a lead from the Request Service form.
      POST: async ({ request }) => {
        if (rateLimited(clientIp(request))) {
          return Response.json(
            { ok: false, error: "Too many requests. Please call us instead." },
            { status: 429 }
          );
        }

        const raw = await request.text();
        if (raw.length > MAX_BODY_BYTES) {
          return Response.json({ ok: false, error: "Request body too large." }, { status: 413 });
        }

        let body: Record<string, unknown>;
        try {
          body = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return Response.json(
            { ok: false, error: "Invalid JSON body." },
            { status: 400 }
          );
        }

        // Honeypot: bots that fill this get a fake success, nothing is stored.
        if (typeof body.company === "string" && body.company.trim() !== "") {
          return Response.json({ ok: true }, { status: 201 });
        }

        const str = (key: string) =>
          typeof body[key] === "string" ? (body[key] as string).trim() : "";
        const name = str("name");
        const phone = str("phone");
        const email = str("email");
        const address = str("address");
        const service = str("service");

        const errors: Record<string, string> = {};
        if (!name) errors.name = "Please enter your name.";
        else if (name.length > FIELD_LIMITS.name)
          errors.name = `Name must be ${FIELD_LIMITS.name} characters or fewer.`;
        if (!phone) errors.phone = "Please enter a valid phone number.";
        else if (!validPhone(phone)) errors.phone = "Please enter a valid phone number.";
        else if (phone.length > FIELD_LIMITS.phone)
          errors.phone = `Phone must be ${FIELD_LIMITS.phone} characters or fewer.`;
        if (!email) errors.email = "Please enter a valid email address.";
        else if (!EMAIL_SHAPE.test(email)) errors.email = "Please enter a valid email address.";
        else if (email.length > FIELD_LIMITS.email)
          errors.email = `Email must be ${FIELD_LIMITS.email} characters or fewer.`;
        if (!address) errors.address = "Please enter the service address.";
        else if (address.length > FIELD_LIMITS.address)
          errors.address = `Address must be ${FIELD_LIMITS.address} characters or fewer.`;
        if (!service) errors.service = "Please choose a service.";
        else if (service.length > FIELD_LIMITS.service)
          errors.service = `Service must be ${FIELD_LIMITS.service} characters or fewer.`;

        if (Object.keys(errors).length > 0) {
          return Response.json({ ok: false, errors }, { status: 400 });
        }

        try {
          const business = await getBusiness();
          const config = toPublicConfig(business);
          assertLaunchSafe(config);
          if (!config.services.some((svc) => svc.title === service)) {
            return Response.json(
              { ok: false, errors: { service: "Please choose a service from the list." } },
              { status: 400 }
            );
          }
          const id = await insertLead(business.id, {
            name,
            phone,
            email,
            address,
            service,
          });
          return Response.json({ ok: true, id }, { status: 201 });
        } catch (err) {
          console.error("POST /api/leads failed:", err);
          return Response.json(
            { ok: false, error: "Unable to save your request. Please call us instead." },
            { status: 500 }
          );
        }
      },
    },
  },
});
