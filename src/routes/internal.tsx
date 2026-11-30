import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import {
  getRequest,
  setResponseHeader,
  setResponseStatus,
} from "@tanstack/react-start/server";
import { useCallback, useEffect, useState } from "react";

import { Homepage } from "~/components/Homepage";
import { checkInternalAccess } from "~/server/internal";
import {
  PROJECT_STATUSES,
  SETUP_FEE_STATUSES,
  MAINTENANCE_STATUSES,
  type CustomerDTO,
  type CustomerPreview,
} from "~/types";

/**
 * The internal customer-management dashboard (Phase 2).
 *
 * Fail-closed gate, checked on the server before anything renders:
 *  - `INTERNAL_ENABLED` not "1"/"true", or `INTERNAL_ADMIN_PASSWORD` unset
 *    → the loader answers 404 and the component renders nothing, so the
 *    dashboard cannot exist by accident on the live site or in an export.
 *  - Gate on but wrong password → 401 + native Basic sign-in prompt.
 *
 * The dashboard never displays leads and never re-displays a customer's admin
 * password — that is shown once, by the create flow, then only a scrypt hash
 * remains anywhere.
 */
const internalGate = createServerFn().handler(async () => {
  const access = checkInternalAccess(getRequest());
  if (access === "disabled") {
    setResponseStatus(404);
    return { state: "disabled" as const };
  }
  if (access === "unauthorized") {
    setResponseStatus(401);
    setResponseHeader("www-authenticate", 'Basic realm="internal", charset="UTF-8"');
    return { state: "unauthorized" as const };
  }
  return { state: "ok" as const };
});

export const Route = createFileRoute("/internal")({
  loader: () => internalGate(),
  component: InternalPage,
});

function InternalPage() {
  const { state } = Route.useLoaderData();
  if (state === "disabled") return null;
  if (state === "unauthorized") return <InternalNotAuthorized />;
  return <InternalDashboard />;
}

/**
 * Minimal sign-in screen (no dashboard markup). The fetch below gets a 401
 * with a Basic challenge from /api/internal/customers, which makes the browser
 * show its native sign-in prompt; once credentials are accepted the page
 * reloads into the dashboard.
 */
function InternalNotAuthorized() {
  useEffect(() => {
    let cancelled = false;
    fetch("/api/internal/customers").then((res) => {
      if (!cancelled && res.ok) window.location.reload();
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <main style={{ maxWidth: 640, margin: "48px auto", padding: "0 20px" }}>
      <h1 style={{ fontSize: "1.25rem" }}>Internal sign-in required</h1>
      <p>
        This dashboard is protected. Sign in with the internal admin password
        (INTERNAL_ADMIN_PASSWORD) in the prompt above; the page opens once you
        are signed in.
      </p>
    </main>
  );
}

/* ---- Dashboard ---- */

const money = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
    .format(cents / 100);

const dollarsToCents = (value: string): number | null => {
  const trimmed = value.trim().replace(/[$,\s]/g, "");
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100);
};

const centsToDollars = (cents: number) => (cents / 100).toFixed(0);

const formatDate = (value: string | null) => {
  if (!value) return null;
  try {
    return new Date(value).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return value;
  }
};

function InternalDashboard() {
  const [customers, setCustomers] = useState<CustomerDTO[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "unauthorized" | "error">(
    "loading"
  );
  const [oncePanel, setOncePanel] = useState<{
    company: string;
    slug: string;
    adminUser: string;
    adminPassword: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoadState("loading");
    try {
      const res = await fetch("/api/internal/customers");
      if (res.status === 401) {
        setLoadState("unauthorized");
        return;
      }
      if (!res.ok) throw new Error("bad response");
      const data = (await res.json()) as { customers?: CustomerDTO[] };
      setCustomers(data.customers ?? []);
      setLoadState("ready");
    } catch {
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    document.title = "Internal — Customers";
    void load();
  }, [load]);

  function onCreated(result: {
    customer: CustomerDTO;
    adminUser: string;
    adminPassword: string;
  }) {
    setOncePanel({
      company: result.customer.company,
      slug: result.customer.business.slug,
      adminUser: result.adminUser,
      adminPassword: result.adminPassword,
    });
    void load();
  }

  function applyUpdated(updated: CustomerDTO) {
    setCustomers((list) => list.map((c) => (c.id === updated.id ? updated : c)));
  }

  return (
    <>
      <div className="admin-header">
        <div className="container">
          <h1>Internal — Customers</h1>
          <a href="/" className="admin-back">← View website</a>
        </div>
      </div>

      <main className="container admin-main">
        <Pipeline customers={customers} />

        {oncePanel && (
          <div className="once-panel" role="alert">
            <h2>Customer created — copy the password now</h2>
            <p>
              <strong>{oncePanel.company}</strong> (<code>{oncePanel.slug}</code>) was created from
              the master template. This is the <strong>only time</strong> the admin password is
              shown — it is stored as a one-way hash and cannot be retrieved again.
            </p>
            <div className="once-creds">
              <div>
                <span className="lead-label">Admin dashboard user</span>
                <br />
                <code>{oncePanel.adminUser}</code>
              </div>
              <div>
                <span className="lead-label">Admin dashboard password</span>
                <br />
                <code className="once-password">{oncePanel.adminPassword}</code>
              </div>
            </div>
            <p className="once-note">
              Their admin dashboard only exists on their own deployment after handoff (Phase 3
              export). Save this password in your password manager now.
            </p>
            <button
              type="button"
              className="btn-refresh"
              onClick={() => setOncePanel(null)}
            >
              I saved it — close
            </button>
          </div>
        )}

        <CreateCustomerForm onCreated={onCreated} unauthorized={loadState === "unauthorized"} />

        <div className="toolbar">
          <p className="admin-count">
            {customers.length} {customers.length === 1 ? "customer" : "customers"} · newest first
          </p>
          <button className="btn-refresh" type="button" onClick={() => void load()}>
            ↻ Refresh
          </button>
        </div>

        <CustomerList
          customers={customers}
          loadState={loadState}
          reload={load}
          applyUpdated={applyUpdated}
        />
      </main>
    </>
  );
}

/** Pipeline view: creation → delivered → live → maintained. */
function Pipeline({ customers }: { customers: CustomerDTO[] }) {
  return (
    <div className="pipeline" aria-label="Project pipeline">
      {PROJECT_STATUSES.map((status) => {
        const count = customers.filter((c) => c.project_status === status).length;
        return (
          <span className="pipeline-stage" key={status}>
            <span className="pipeline-name">{status}</span>
            <span className="pipeline-count">{count}</span>
          </span>
        );
      })}
    </div>
  );
}

function CustomerList({
  customers,
  loadState,
  reload,
  applyUpdated,
}: {
  customers: CustomerDTO[];
  loadState: "loading" | "ready" | "unauthorized" | "error";
  reload: () => Promise<void>;
  applyUpdated: (c: CustomerDTO) => void;
}) {
  if (loadState === "loading") return <p className="admin-note">Loading customers…</p>;
  if (loadState === "unauthorized") {
    return (
      <div className="empty-state">
        <strong>Not authorized.</strong>
        <p style={{ margin: "6px 0 0" }}>Reload the page and sign in with the internal password.</p>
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
        Could not load customers.{" "}
        <button className="btn-refresh" type="button" style={{ marginLeft: 8 }} onClick={() => void reload()}>
          Retry
        </button>
      </div>
    );
  }
  if (customers.length === 0) {
    return (
      <div className="empty-state">
        <strong>No customers yet.</strong>
        <p style={{ margin: "6px 0 0" }}>
          Create the first one with the form above — the master template is duplicated for them.
        </p>
      </div>
    );
  }
  return (
    <div>
      {customers.map((customer) => (
        <CustomerCard key={customer.id} customer={customer} applyUpdated={applyUpdated} />
      ))}
    </div>
  );
}

/* ---- Create form ---- */

function CreateCustomerForm({
  onCreated,
  unauthorized,
}: {
  onCreated: (r: { customer: CustomerDTO; adminUser: string; adminPassword: string }) => void;
  unauthorized: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState({
    slug: "",
    company: "",
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    notes: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const set = (field: keyof typeof values) => (e: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [field]: e.target.value }));

  async function submit(e: { preventDefault: () => void }) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const res = await fetch("/api/internal/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: values.slug.trim().toLowerCase(),
          company: values.company.trim(),
          contactName: values.contactName.trim() || null,
          contactEmail: values.contactEmail.trim() || null,
          contactPhone: values.contactPhone.trim() || null,
          notes: values.notes,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        customer?: CustomerDTO;
        adminUser?: string;
        adminPassword?: string;
      };
      if (!res.ok || !data.ok || !data.customer) {
        setError(data.error ?? "Could not create the customer. Check the slug and try again.");
        return;
      }
      onCreated({
        customer: data.customer,
        adminUser: data.adminUser ?? "admin",
        adminPassword: data.adminPassword ?? "",
      });
      setValues({ slug: "", company: "", contactName: "", contactEmail: "", contactPhone: "", notes: "" });
      setOpen(false);
    } catch {
      setError("Could not create the customer. Please try again.");
    } finally {
      setCreating(false);
    }
  }

  if (!open) {
    return (
      <div className="create-row">
        <button type="button" className="btn-refresh" onClick={() => setOpen(true)}>
          + New customer (duplicate master)
        </button>
        {unauthorized && <span className="admin-note">Session expired — reload to sign in.</span>}
      </div>
    );
  }

  return (
    <form className="internal-form create-form" onSubmit={submit}>
      <h2>New customer</h2>
      <p className="admin-note">
        Duplicates the master template into a fresh site configuration for this customer: demo
        mode on, fresh admin password, no leads copied.
      </p>
      <div className="internal-grid">
        <div className="field">
          <label htmlFor="new-slug">Site slug <span className="req">*</span></label>
          <input
            id="new-slug"
            required
            maxLength={63}
            placeholder="acme-heating"
            value={values.slug}
            onChange={set("slug")}
          />
          <p className="field-hint">Lowercase letters, digits and dashes. Becomes their site identifier.</p>
        </div>
        <div className="field">
          <label htmlFor="new-company">Company <span className="req">*</span></label>
          <input
            id="new-company"
            required
            maxLength={120}
            placeholder="Acme Heating & Air"
            value={values.company}
            onChange={set("company")}
          />
        </div>
        <div className="field">
          <label htmlFor="new-contact">Contact name</label>
          <input id="new-contact" maxLength={120} value={values.contactName} onChange={set("contactName")} />
        </div>
        <div className="field">
          <label htmlFor="new-email">Contact email</label>
          <input id="new-email" type="email" maxLength={200} value={values.contactEmail} onChange={set("contactEmail")} />
        </div>
        <div className="field">
          <label htmlFor="new-phone">Contact phone</label>
          <input id="new-phone" maxLength={40} value={values.contactPhone} onChange={set("contactPhone")} />
        </div>
        <div className="field internal-full">
          <label htmlFor="new-notes">Notes</label>
          <textarea id="new-notes" rows={2} maxLength={2000} value={values.notes} onChange={set("notes")} />
        </div>
      </div>
      {error && <p className="field-error show">{error}</p>}
      <div className="internal-actions">
        <button type="submit" className="btn-refresh" disabled={creating}>
          {creating ? "Creating…" : "Create customer"}
        </button>
        <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/* ---- Customer card ---- */

function CustomerCard({
  customer,
  applyUpdated,
}: {
  customer: CustomerDTO;
  applyUpdated: (c: CustomerDTO) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [preview, setPreview] = useState<CustomerPreview | null>(null);
  const [previewError, setPreviewError] = useState(false);

  const [form, setForm] = useState({
    company: customer.company,
    contactName: customer.contact_name ?? "",
    contactEmail: customer.contact_email ?? "",
    contactPhone: customer.contact_phone ?? "",
    projectStatus: customer.project_status as string,
    setupFeeStatus: customer.setup_fee_status as string,
    setupFeeAmount: centsToDollars(customer.setup_fee_amount),
    maintenanceStatus: customer.maintenance_status as string,
    maintenanceAmount: centsToDollars(customer.maintenance_amount),
    notes: customer.notes,
    name: customer.business.name,
    shortName: customer.business.short_name ?? "",
    tagline: customer.business.tagline ?? "",
    heroHeadline: customer.business.hero_headline ?? "",
    heroSubhead: customer.business.hero_subhead ?? "",
    phoneDisplay: customer.business.phone_display ?? "",
    phoneHref: customer.business.phone_href ?? "",
    email: customer.business.email ?? "",
  });

  const set = (field: keyof typeof form) =>
    (e: { target: { value: string } }) => setForm((f) => ({ ...f, [field]: e.target.value }));

  async function save() {
    setError(null);
    const setupCents = dollarsToCents(form.setupFeeAmount);
    const maintenanceCents = dollarsToCents(form.maintenanceAmount);
    if (setupCents === null || maintenanceCents === null) {
      setError("Fee amounts must be dollar numbers.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/internal/customers/${encodeURIComponent(customer.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer: {
            company: form.company.trim(),
            contactName: form.contactName.trim() || null,
            contactEmail: form.contactEmail.trim() || null,
            contactPhone: form.contactPhone.trim() || null,
            projectStatus: form.projectStatus,
            setupFeeStatus: form.setupFeeStatus,
            setupFeeAmount: setupCents,
            maintenanceStatus: form.maintenanceStatus,
            maintenanceAmount: maintenanceCents,
            notes: form.notes,
          },
          business: {
            name: form.name.trim(),
            short_name: form.shortName.trim() || null,
            tagline: form.tagline.trim() || null,
            hero_headline: form.heroHeadline.trim() || null,
            hero_subhead: form.heroSubhead.trim() || null,
            phone_display: form.phoneDisplay.trim() || null,
            phone_href: form.phoneHref.trim() || null,
            email: form.email.trim() || null,
          },
        }),
      });
      const data = (await res.json()) as { ok?: boolean; customer?: CustomerDTO; error?: string };
      if (!res.ok || !data.ok || !data.customer) {
        setError(data.error ?? "Could not save changes.");
        return;
      }
      applyUpdated(data.customer);
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 2000);
    } catch {
      setError("Could not save changes. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function togglePreview() {
    if (showPreview) {
      setShowPreview(false);
      return;
    }
    setPreviewError(false);
    setShowPreview(true);
    if (preview) return;
    try {
      const res = await fetch(`/api/internal/customers/${encodeURIComponent(customer.id)}`);
      if (!res.ok) throw new Error("bad response");
      const data = (await res.json()) as { ok?: boolean; preview?: CustomerPreview };
      if (!data.ok || !data.preview) throw new Error("no preview");
      setPreview(data.preview);
    } catch {
      setPreviewError(true);
    }
  }

  const delivered = formatDate(customer.delivered_at);
  const maintained = formatDate(customer.maintenance_started_at);

  return (
    <article className="lead-card customer-card" id={`customer-${customer.id}`}>
      <div className="lead-top">
        <h2 className="lead-name">{customer.company}</h2>
        <p className="lead-time">Created {formatDate(customer.created_at)}</p>
      </div>
      <div className="customer-meta">
        <span className="lead-service">{customer.business.slug}</span>
        <span className="chip chip-status">{customer.project_status}</span>
        <span className="chip">Setup fee: {customer.setup_fee_status}</span>
        <span className="chip">Maintenance: {customer.maintenance_status}</span>
        {delivered && <span className="chip">Delivered {delivered}</span>}
        {maintained && <span className="chip">Maintained since {maintained}</span>}
      </div>

      <button type="button" className="btn-secondary" onClick={() => void togglePreview()}>
        {showPreview ? "Hide preview" : "Preview site"}
      </button>

      {showPreview && (
        <div className="preview-frame">
          <p className="preview-note">
            Internal preview of <strong>{customer.business.slug}</strong> — not publicly accessible.
            Leads are not collected here.
          </p>
          {previewError && <p className="field-error show">Could not load the preview.</p>}
          {!preview && !previewError && <p className="admin-note">Loading preview…</p>}
          {preview && <PreviewBlock preview={preview} />}
        </div>
      )}

      <details className="customer-edit" open={false}>
        <summary>Edit customer &amp; site details</summary>
        <form
          className="internal-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <h3>Project</h3>
          <div className="internal-grid">
            <div className="field">
              <label htmlFor={`c-${customer.id}-company`}>Company</label>
              <input id={`c-${customer.id}-company`} maxLength={120} value={form.company} onChange={set("company")} />
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-status`}>Project status</label>
              <select id={`c-${customer.id}-status`} value={form.projectStatus} onChange={set("projectStatus")}>
                {PROJECT_STATUSES.map((s) => (
                  <option value={s} key={s}>{s}</option>
                ))}
              </select>
              <p className="field-hint">Choosing “Delivered” records the delivery date automatically.</p>
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-contact`}>Contact name</label>
              <input id={`c-${customer.id}-contact`} maxLength={120} value={form.contactName} onChange={set("contactName")} />
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-email`}>Contact email</label>
              <input id={`c-${customer.id}-email`} type="email" maxLength={200} value={form.contactEmail} onChange={set("contactEmail")} />
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-phone`}>Contact phone</label>
              <input id={`c-${customer.id}-phone`} maxLength={40} value={form.contactPhone} onChange={set("contactPhone")} />
            </div>
          </div>

          <h3>Payments (tracked manually)</h3>
          <div className="internal-grid">
            <div className="field">
              <label htmlFor={`c-${customer.id}-fee-status`}>Setup fee status</label>
              <select id={`c-${customer.id}-fee-status`} value={form.setupFeeStatus} onChange={set("setupFeeStatus")}>
                {SETUP_FEE_STATUSES.map((s) => (
                  <option value={s} key={s}>{s}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-fee-amount`}>Setup fee ($)</label>
              <input
                id={`c-${customer.id}-fee-amount`}
                inputMode="decimal"
                value={form.setupFeeAmount}
                onChange={set("setupFeeAmount")}
              />
              <p className="field-hint">Current: {money(customer.setup_fee_amount)}</p>
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-maint-status`}>Maintenance status</label>
              <select id={`c-${customer.id}-maint-status`} value={form.maintenanceStatus} onChange={set("maintenanceStatus")}>
                {MAINTENANCE_STATUSES.map((s) => (
                  <option value={s} key={s}>{s}</option>
                ))}
              </select>
              <p className="field-hint">Choosing “Active” records the start date automatically.</p>
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-maint-amount`}>Maintenance ($/month)</label>
              <input
                id={`c-${customer.id}-maint-amount`}
                inputMode="decimal"
                value={form.maintenanceAmount}
                onChange={set("maintenanceAmount")}
              />
              <p className="field-hint">Current: {money(customer.maintenance_amount)}/mo</p>
            </div>
          </div>

          <h3>Site details</h3>
          <div className="internal-grid">
            <div className="field">
              <label htmlFor={`c-${customer.id}-name`}>Business name</label>
              <input id={`c-${customer.id}-name`} maxLength={120} value={form.name} onChange={set("name")} />
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-short`}>Short name</label>
              <input id={`c-${customer.id}-short`} maxLength={60} value={form.shortName} onChange={set("shortName")} />
            </div>
            <div className="field internal-full">
              <label htmlFor={`c-${customer.id}-tagline`}>Tagline</label>
              <input id={`c-${customer.id}-tagline`} maxLength={200} value={form.tagline} onChange={set("tagline")} />
            </div>
            <div className="field internal-full">
              <label htmlFor={`c-${customer.id}-hero`}>Hero headline</label>
              <input id={`c-${customer.id}-hero`} maxLength={200} value={form.heroHeadline} onChange={set("heroHeadline")} />
            </div>
            <div className="field internal-full">
              <label htmlFor={`c-${customer.id}-herosub`}>Hero subhead</label>
              <textarea id={`c-${customer.id}-herosub`} rows={2} maxLength={400} value={form.heroSubhead} onChange={set("heroSubhead")} />
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-phoned`}>Phone display</label>
              <input id={`c-${customer.id}-phoned`} maxLength={40} value={form.phoneDisplay} onChange={set("phoneDisplay")} />
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-phoneh`}>Phone link (tel:)</label>
              <input id={`c-${customer.id}-phoneh`} maxLength={60} value={form.phoneHref} onChange={set("phoneHref")} />
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-bemail`}>Email</label>
              <input id={`c-${customer.id}-bemail`} type="email" maxLength={200} value={form.email} onChange={set("email")} />
            </div>
          </div>

          <h3>Notes</h3>
          <textarea
            className="internal-notes"
            rows={3}
            maxLength={2000}
            placeholder="Anything worth remembering about this project."
            value={form.notes}
            onChange={set("notes")}
          />

          {error && <p className="field-error show">{error}</p>}
          {savedFlash && <p className="saved-flash">Saved.</p>}
          <div className="internal-actions">
            <button type="submit" className="btn-refresh" disabled={saving}>
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </form>
      </details>
    </article>
  );
}

/** Renders the customer's homepage inline (no lead capture in previews). */
function PreviewBlock({ preview }: { preview: CustomerPreview }) {
  return <Homepage cfg={preview.siteConfig} preview />;
}
