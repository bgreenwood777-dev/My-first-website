// Vercel Build Output API function entry.
//
// The Build Output Node launcher invokes the default export as a classic Node
// `(req, res)` handler — NOT a web handler. TanStack Start emits a portable web
// fetch handler (dist/server/server.js), so we adapt: Node IncomingMessage → web
// Request, run the fetch handler, stream the web Response back onto ServerResponse.
// Node 22 has global Request/Response/Headers/ReadableStream.
//
// Bundled (with its deps + the SSR handler's dynamic ./assets chunks) into
// .vercel/output/functions/render.func/index.mjs by build-vercel.sh.
import type { IncomingMessage, ServerResponse } from "node:http";

import handler from "./dist/server/server.js";
import {
  checkInternalAccess,
  internalNotFoundResponse,
  internalUnauthorizedResponse,
} from "./src/server/internal.ts";

const fetchHandler = handler as {
  fetch: (request: Request) => Response | Promise<Response>;
};

const toWebRequest = (req: IncomingMessage): Request => {
  const host = req.headers.host ?? "localhost";
  const proto = (req.headers["x-forwarded-proto"] as string | undefined) ?? "https";
  const url = `${proto}://${host}${req.url ?? "/"}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const v of value) headers.append(key, v);
    else if (value != null) headers.set(key, value);
  }
  const method = req.method ?? "GET";
  const hasBody = method !== "GET" && method !== "HEAD";
  return new Request(url, {
    method,
    headers,
    ...(hasBody ? { body: req as unknown as ReadableStream, duplex: "half" } : {}),
  } as RequestInit);
};

export default async function vercelHandler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  try {
    const webReq = toWebRequest(req);
    // The /internal dashboard is gated HERE, at the HTTP entry, so its
    // fail-closed 404/401 cannot depend on SSR page-render status handling:
    // without INTERNAL_ENABLED + INTERNAL_ADMIN_PASSWORD it does not exist —
    // which is exactly the state a customer export ships in.
    const { pathname } = new URL(webReq.url);
    if (pathname === "/internal" || pathname.startsWith("/api/internal")) {
      const access = checkInternalAccess(webReq);
      if (access === "disabled") {
        const notFound = internalNotFoundResponse();
        res.statusCode = notFound.status;
        res.end(await notFound.text());
        return;
      }
      if (access === "unauthorized") {
        const unauthorized = internalUnauthorizedResponse();
        res.statusCode = unauthorized.status;
        unauthorized.headers.forEach((value, key) => res.setHeader(key, value));
        res.end(await unauthorized.text());
        return;
      }
    }
    const webRes = await fetchHandler.fetch(webReq);
    res.statusCode = webRes.status;
    webRes.headers.forEach((value, key) => res.setHeader(key, value));
    if (webRes.body) {
      const reader = webRes.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
    }
    res.end();
  } catch (error) {
    // Log the detail server-side (captured by the host's function logs); never
    // return a stack trace to the public visitor of the site.
    console.error("[team-site] SSR request failed", error);
    res.statusCode = 500;
    res.setHeader("content-type", "text/plain");
    res.end("Internal Server Error");
  }
}
