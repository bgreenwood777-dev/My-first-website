import { createFileRoute } from "@tanstack/react-router";

/**
 * Internal customer-management dashboard route — the UI arrives in Phase 2.
 *
 * The route answers a plain 404 unless `INTERNAL_ENABLED` is explicitly set
 * ("1" or "true") in the server environment. Nothing about businesses,
 * customers or leads is served here while it is disabled, and the Phase 3
 * customer export must ship with it disabled (no INTERNAL_ENABLED in .env).
 * Tests assert the 404 when the flag is unset.
 */
function internalEnabled(): boolean {
  const flag = process.env.INTERNAL_ENABLED;
  return flag === "1" || flag === "true";
}

const notFound = () =>
  new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });

export const Route = createFileRoute("/internal")({
  server: {
    handlers: {
      GET: async () => {
        if (!internalEnabled()) return notFound();
        return Response.json({
          ok: true,
          note: "Internal dashboard arrives in Phase 2 (customer management).",
        });
      },
      HEAD: notFound,
      POST: notFound,
      PUT: notFound,
      PATCH: notFound,
      DELETE: notFound,
    },
  },
});
