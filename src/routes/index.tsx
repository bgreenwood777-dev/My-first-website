import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { useEffect } from "react";

import { Homepage } from "~/components/Homepage";
import { getPublicSiteConfig } from "~/server/business";
import type { SiteConfig } from "~/types";

const loadConfig = createServerFn().handler(async (): Promise<SiteConfig> => {
  return getPublicSiteConfig();
});

export const Route = createFileRoute("/")({
  loader: () => loadConfig(),
  component: Home,
  errorComponent: ({ error }) => {
    console.error("Homepage failed to render:", error);
    return (
      <p
        style={{
          background: "#dc2626",
          color: "#fff",
          padding: "10px 16px",
          margin: 0,
          textAlign: "center",
        }}
      >
        Site configuration failed to load. Please refresh, or call us.
      </p>
    );
  },
});

function Home() {
  const cfg = Route.useLoaderData();
  useEffect(() => {
    document.title = cfg.name;
  }, [cfg.name]);
  return <Homepage cfg={cfg} />;
}
