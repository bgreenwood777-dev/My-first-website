import { createFileRoute } from "@tanstack/react-router";

import { getPublicConfig } from "~/server/business";

export const Route = createFileRoute("/api/config")({
  server: {
    handlers: {
      GET: async () => {
        try {
          return Response.json(await getPublicConfig());
        } catch (err) {
          console.error("GET /api/config failed:", err);
          return Response.json(
            { ok: false, error: "Unable to load business configuration." },
            { status: 500 }
          );
        }
      },
    },
  },
});
