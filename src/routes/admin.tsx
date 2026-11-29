import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import {
  getRequest,
  setResponseHeader,
  setResponseStatus,
} from "@tanstack/react-start/server";
import { useCallback, useEffect, useState } from "react";

import { authenticateAdmin } from "~/server/business";
import { LEAD_STATUSES, type LeadDTO, type LeadStatus } from "~/types";

/**
 * Server-side admin gate. The dashboard markup is rendered only when this
 * passes; the SSR response for an unauthenticated /admin request is a 401 that
 * asks the browser for the admin credentials (native prompt). No dashboard
 * markup or dashboard-only data is ever produced before this check succeeds.
 */
const adminGate = createServerFn().handler(async () => {
  const business = await authenticateAdmin(getRequest());
  if (business) return { authorized: true as const, name: business.name };
  setResponseStatus(401);
  setResponseHeader("www-authenticate", 'Basic realm="admin", charset="UTF-8"');
  return { authorized: false as const, name: "" };
});

export const Route = createFileRoute("/admin")({
  loader: () => adminGate(),
  component: AdminPage,
});

function AdminPage() {
  const { authorized, name } = Route.useLoaderData();
  if (!authorized) {
    return <AdminNotAuthorized name={name} />;
  }
  return <AdminDashboard businessName={name} />;
}

/**
 * Minimal sign-in screen (no dashboard markup). The fetch below gets a 401
 * with a Basic challenge from /api/leads, which makes the browser show its
 * native sign-in prompt; once credentials are accepted the page reloads into
 * the dashboard.
 */
function AdminNotAuthorized({ name }: { name: string }) {
  useEffect(() => {
    let cancelled = false;
    fetch("/api/leads").then((res) => {
      if (!cancelled && res.ok) window.location.reload();
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <main style={{ maxWidth: 640, margin: "48px auto", padding: "0 20px" }}>
      <h1 style={{ fontSize: "1.25rem" }}>Admin sign-in required</h1>
      <p>
        This dashboard is protected. Sign in with the admin credentials
        for <strong>{name || "this business"}</strong> in the prompt above;
        the page opens once you are signed in.
      </p>
      <p>
        <a href="/" style={{ color: "var(--primary, #0f4c81)", fontWeight: 600 }}>← View website</a>
      </p>
    </main>
  );
}

/* ---- Dashboard ---- */

function AdminDashboard({ businessName }: { businessName: string }) {
  const [leads, setLeads] = useState<LeadDTO[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "unauthorized" | "error">(
    "loading"
  );
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    document.title = `Lead Dashboard — ${businessName}`;
  }, [businessName]);

  const load = useCallback(async () => {
    setLoadState("loading");
    try {
      const res = await fetch("/api/leads");
      if (res.status === 401) {
        setLoadState("unauthorized");
        return;
      }
      if (!res.ok) throw new Error("bad response");
      const data = (await res.json()) as { leads?: LeadDTO[] };
      setLeads(data.leads ?? []);
      setLoadState("ready");
    } catch {
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function changeStatus(lead: LeadDTO, status: LeadStatus) {
    if (updating || status === lead.status) return;
    setUpdating(true);
    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(lead.id)}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error("update failed");
      const data = (await res.json()) as { lead: LeadDTO };
      setLeads((list) =>
        list.map((l) => (l.id === lead.id ? { ...l, status: data.lead.status } : l))
      );
    } catch {
      window.alert("Could not update status. Please try again.");
      void load();
    } finally {
      setUpdating(false);
    }
  }

  return (
    <>
      <div className="admin-header">
        <div className="container">
          <h1>Lead Dashboard — {businessName}</h1>
          <a href="/" className="admin-back">← View website</a>
        </div>
      </div>

      <main className="container admin-main">
        <div className="status-chips">
          {LEAD_STATUSES.map((status) => (
            <span className="status-chip" key={status}>
              {status}{" "}
              <span className="count">{leads.filter((l) => l.status === status).length}</span>
            </span>
          ))}
        </div>
        <div className="toolbar">
          <p className="admin-count">
            {leads.length} {leads.length === 1 ? "lead" : "leads"} · newest first
          </p>
          <button className="btn-refresh" type="button" onClick={() => void load()}>
            ↻ Refresh
          </button>
        </div>
        <LeadList
          leads={leads}
          loadState={loadState}
          changeStatus={changeStatus}
          load={load}
        />
      </main>
    </>
  );
}

function formatTime(value: string): string {
  try {
    return new Date(value).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return value;
  }
}

function LeadList({
  leads,
  loadState,
  changeStatus,
  load,
}: {
  leads: LeadDTO[];
  loadState: "loading" | "ready" | "unauthorized" | "error";
  changeStatus: (lead: LeadDTO, status: LeadStatus) => void;
  load: () => void;
}) {
  if (loadState === "loading") {
    return <p className="admin-note">Loading leads…</p>;
  }
  if (loadState === "unauthorized") {
    return (
      <div className="empty-state">
        <strong>Not authorized.</strong>
        <p style={{ margin: "6px 0 0" }}>Reload the page and sign in with the admin credentials.</p>
        <p style={{ margin: "10px 0 0" }}>
          <button className="btn-refresh" type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </p>
      </div>
    );
  }
  if (loadState === "error") {
    return (
      <div className="empty-state">
        Could not load leads.{" "}
        <button
          className="btn-refresh"
          type="button"
          style={{ marginLeft: 8 }}
          onClick={load}
        >
          Retry
        </button>
      </div>
    );
  }
  if (leads.length === 0) {
    return (
      <div className="empty-state">
        <strong>No leads yet.</strong>
        <p style={{ margin: "6px 0 0" }}>
          Submissions from the Request Service form will appear here.
        </p>
      </div>
    );
  }
  return (
    <div>
      {leads.map((lead) => (
        <article className={`lead-card status-${lead.status}`} key={lead.id}>
          <div className="lead-top">
            <h2 className="lead-name">{lead.name}</h2>
            <p className="lead-time">Received {formatTime(lead.created_at)}</p>
          </div>
          <div className="lead-grid">
            <div>
              <span className="lead-label">Phone</span>
              <br />
              <a href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`}>{lead.phone}</a>
            </div>
            <div>
              <span className="lead-label">Email</span>
              <br />
              <a href={`mailto:${lead.email}`}>{lead.email}</a>
            </div>
            <div>
              <span className="lead-label">Address</span>
              <br />
              {lead.address}
            </div>
          </div>
          <div>
            <span className="lead-label">Service</span>
            <br />
            <span className="lead-service">{lead.service}</span>
          </div>
          <div className="lead-status" style={{ marginTop: 14 }}>
            <label htmlFor={`status-${lead.id}`} className="lead-label" style={{ margin: 0 }}>
              Status
            </label>
            <select
              id={`status-${lead.id}`}
              value={lead.status}
              onChange={(e) => changeStatus(lead, e.target.value as LeadStatus)}
            >
              {LEAD_STATUSES.map((status) => (
                <option value={status} key={status}>{status}</option>
              ))}
            </select>
          </div>
        </article>
      ))}
    </div>
  );
}
