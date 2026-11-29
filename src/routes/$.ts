import { createFileRoute } from "@tanstack/react-router";

/**
 * Catch-all: any path that is not a defined route answers 404 with no markup.
 * This is what keeps static-looking admin paths (/admin.html, /admin.js) from
 * ever serving dashboard files — they do not exist in this app.
 */
const notFound = () =>
  new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });

export const Route = createFileRoute("/$")({
  server: {
    handlers: {
      GET: notFound,
      HEAD: notFound,
      POST: notFound,
      PUT: notFound,
      PATCH: notFound,
      DELETE: notFound,
    },
  },
});
