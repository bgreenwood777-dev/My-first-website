import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import {
  getRequest,
  setResponseHeader,
  setResponseStatus,
} from "@tanstack/react-start/server";
import { useCallback, useEffect, useState } from "react";

import { Homepage } from "~/components/Homepage";
import { formatPlanPrice } from "~/components/planStrings";
import {
  adoptServerRules,
  editRulesText,
  initialRulesDraft,
  savedRulesDraft,
  savableRules,
  type RulesDraft,
} from "~/components/rulesForm";
import { checkInternalAccess } from "~/server/internal";
import {
  BILLABLE_STATUSES,
  MAINTENANCE_STATUSES,
  PLAN_CODES,
  PLAN_LABELS,
  PROJECT_STATUSES,
  SETUP_FEE_STATUSES,
  type BillableWorkDTO,
  type CustomerDTO,
  type CustomerPreview,
  type MaintenancePlanDTO,
  type PlanCode,
} from "~/types";

/**
 * The internal customer-management dashboard (Phase 2).
 *
 * Fail-closed gate, checked on the server before anything renders:
 *  - `INTERNAL_ADMIN_PASSWORD` unset → the loader answers 404 and the component
 *    renders nothing, so the dashboard cannot exist by accident on the live
 *    site or in an export. There is no second flag to forget.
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
  const [plans, setPlans] = useState<MaintenancePlanDTO[]>([]);
  const [rules, setRules] = useState<string[]>([]);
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

  const loadPlans = useCallback(async () => {
    try {
      const res = await fetch("/api/internal/plans");
      if (!res.ok) return;
      const data = (await res.json()) as { plans?: MaintenancePlanDTO[]; rules?: string[] };
      setPlans(data.plans ?? []);
      setRules(data.rules ?? []);
    } catch {
      // The plan selector still works; the copy beside it just stays empty.
    }
  }, []);

  useEffect(() => {
    document.title = "Internal — Customers";
    void load();
    void loadPlans();
  }, [load, loadPlans]);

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

        <PlansEditor plans={plans} rules={rules} reloadPlans={loadPlans} />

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
          plans={plans}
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
  plans,
}: {
  customers: CustomerDTO[];
  loadState: "loading" | "ready" | "unauthorized" | "error";
  reload: () => Promise<void>;
  applyUpdated: (c: CustomerDTO) => void;
  plans: MaintenancePlanDTO[];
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
        <CustomerCard
          key={customer.id}
          customer={customer}
          applyUpdated={applyUpdated}
          plans={plans}
          reload={reload}
        />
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

/* ---- Plans & rules editor (owner copy, shown verbatim) ---- */

/**
 * Edits the three service levels (name, price, bullet copy — one bullet per
 * line) and the service-rules block. What is shown beside the plan selector
 * comes from here, so price and promise are never separated.
 */
function PlansEditor({
  plans,
  rules,
  reloadPlans,
}: {
  plans: MaintenancePlanDTO[];
  rules: string[];
  reloadPlans: () => Promise<void>;
}) {
  return (
    <details className="plans-editor">
      <summary>Maintenance plans &amp; service rules (editable copy)</summary>
      <p className="admin-note">
        The Monthly Maintenance &amp; Support levels below are what the plan selector shows each
        customer project. Edit price or wording here; customer prices stay separate per-customer
        overrides.
      </p>
      <div className="plans-grid">
        {plans.map((plan) => (
          <PlanForm key={plan.code} plan={plan} reloadPlans={reloadPlans} />
        ))}
      </div>
      <RulesForm rules={rules} reloadPlans={reloadPlans} />
    </details>
  );
}

function PlanForm({
  plan,
  reloadPlans,
}: {
  plan: MaintenancePlanDTO;
  reloadPlans: () => Promise<void>;
}) {
  const [name, setName] = useState(plan.name);
  const [price, setPrice] = useState(centsToDollars(plan.monthly_amount_cents));
  const [bullets, setBullets] = useState(plan.bullets.join("\n"));
  const [saving, setSaving] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  async function save(e: { preventDefault: () => void }) {
    e.preventDefault();
    const cents = dollarsToCents(price);
    if (cents === null) {
      setFlash("Price must be a dollar amount.");
      return;
    }
    setSaving(true);
    setFlash(null);
    try {
      const res = await fetch("/api/internal/plans", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: plan.code,
          name: name.trim(),
          monthlyAmountCents: cents,
          bullets: bullets.split("\n").map((line) => line.trim()).filter(Boolean),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      setFlash(data.ok ? "Saved." : (data.error ?? "Could not save."));
      if (data.ok) await reloadPlans();
    } catch {
      setFlash("Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="plan-form" onSubmit={save}>
      <h3>
        {PLAN_LABELS[plan.code as PlanCode] ?? plan.code} ·{" "}
        <span className="plan-price">{formatPlanPrice(plan.monthly_amount_cents)}</span>
      </h3>
      <div className="field">
        <label htmlFor={`plan-${plan.code}-name`}>Name</label>
        <input id={`plan-${plan.code}-name`} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`plan-${plan.code}-price`}>Price ($/month)</label>
        <input
          id={`plan-${plan.code}-price`}
          inputMode="decimal"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`plan-${plan.code}-bullets`}>Written scope (one per line)</label>
        <textarea
          id={`plan-${plan.code}-bullets`}
          rows={6}
          value={bullets}
          onChange={(e) => setBullets(e.target.value)}
        />
      </div>
      {flash && <p className={flash === "Saved." ? "saved-flash" : "field-error show"}>{flash}</p>}
      <button type="submit" className="btn-secondary" disabled={saving}>
        {saving ? "Saving…" : "Save plan"}
      </button>
    </form>
  );
}

function RulesForm({ rules, reloadPlans }: { rules: string[]; reloadPlans: () => Promise<void> }) {
  // `rules` arrives from an async parent fetch, so the editor mounts before
  // the stored rules exist here. The draft state machine
  // (~/components/rulesForm) adopts the server copy once it loads — filling
  // the textarea — while never clobbering unsaved typing, and refuses to save
  // an empty list (which would wipe the stored rules).
  const [draft, setDraft] = useState<RulesDraft>(() => initialRulesDraft(rules));
  const [saving, setSaving] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  const adopted = adoptServerRules(draft, rules);
  if (adopted !== draft) setDraft(adopted);

  async function save(e: { preventDefault: () => void }) {
    e.preventDefault();
    const { rules: nextRules, error } = savableRules(draft);
    if (error) {
      setFlash(error);
      return;
    }
    setSaving(true);
    setFlash(null);
    try {
      const res = await fetch("/api/internal/plans", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rules: nextRules }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      setFlash(data.ok ? "Saved." : (data.error ?? "Could not save."));
      if (data.ok) {
        setDraft(() => savedRulesDraft(nextRules));
        await reloadPlans();
      }
    } catch {
      setFlash("Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="rules-form" onSubmit={save}>
      <h3>Service rules (shown with the plans)</h3>
      <textarea
        rows={5}
        aria-label="Service rules, one per line"
        value={draft.text}
        onChange={(e) => setDraft((current) => editRulesText(current, e.target.value))}
      />
      {flash && <p className={flash === "Saved." ? "saved-flash" : "field-error show"}>{flash}</p>}
      <div className="internal-actions">
        <button type="submit" className="btn-secondary" disabled={saving}>
          {saving ? "Saving…" : "Save rules"}
        </button>
      </div>
    </form>
  );
}

/* ---- Customer card ---- */

function CustomerCard({
  customer,
  applyUpdated,
  plans,
  reload,
}: {
  customer: CustomerDTO;
  applyUpdated: (c: CustomerDTO) => void;
  plans: MaintenancePlanDTO[];
  reload: () => Promise<void>;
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
    maintenancePlan: customer.maintenance_plan as string,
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

  // The plan selector always shows the chosen plan's price and written scope
  // beside it, so price and promise are never separated. The strings are the
  // same ones the public /plans page renders (~/components/planStrings).
  const selectedPlan = plans.find((p) => p.code === form.maintenancePlan) ?? null;

  function onPlanChange(value: string) {
    setForm((f) => {
      const plan = plans.find((p) => p.code === value);
      // Choosing a service level pre-fills its price; the per-customer
      // override stays editable below.
      return {
        ...f,
        maintenancePlan: value,
        maintenanceAmount: plan ? centsToDollars(plan.monthly_amount_cents) : f.maintenanceAmount,
      };
    });
  }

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
            maintenancePlan: form.maintenancePlan,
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
        <span className="chip">Maintenance &amp; Support: {customer.maintenance_status}</span>
        {delivered && <span className="chip">Delivered {delivered}</span>}
        {maintained && <span className="chip">Maintained since {maintained}</span>}
      </div>

      <div className="figures">
        <div className="figure">
          <span className="figure-label">Monthly Maintenance &amp; Support</span>
          <span className="figure-value">
            {money(customer.maintenance_amount)}
            <span className="figure-unit">/month</span>
          </span>
        </div>
        <div className="figure">
          <span className="figure-label">Billable extras (one-off)</span>
          <span className="figure-value">
            {money(customer.extra_work_total)}
            <span className="figure-unit"> · {customer.extra_work_count} items</span>
          </span>
        </div>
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

      <BillableWorkSection customer={customer} reload={reload} />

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
              <p className="field-hint">Current: {money(customer.setup_fee_amount)} · ladder $499–$999</p>
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-plan`}>Support plan</label>
              <select
                id={`c-${customer.id}-plan`}
                value={form.maintenancePlan}
                onChange={(e) => onPlanChange(e.target.value)}
              >
                {PLAN_CODES.map((code) => (
                  <option value={code} key={code}>{PLAN_LABELS[code]}</option>
                ))}
              </select>
              <p className="field-hint">The plan's price and written scope are shown beside it.</p>
            </div>
            <div className="field plan-info-field internal-full">
              <span className="plan-info-label">Plan shown to this customer</span>
              {selectedPlan ? (
                <div className="plan-info">
                  <p className="plan-info-price">
                    <strong>{selectedPlan.name}</strong> —{" "}
                    {formatPlanPrice(selectedPlan.monthly_amount_cents)}
                  </p>
                  <ul className="plan-bullets">
                    {selectedPlan.bullets.map((bullet) => (
                      <li key={bullet}>{bullet}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="field-hint">
                  {form.maintenancePlan === "custom"
                    ? "Custom plan — set the price below and note the scope in Notes."
                    : "No plan selected yet. Choose Basic, Standard or Premium to see its scope."}
                </p>
              )}
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-maint-status`}>Maintenance &amp; Support status</label>
              <select id={`c-${customer.id}-maint-status`} value={form.maintenanceStatus} onChange={set("maintenanceStatus")}>
                {MAINTENANCE_STATUSES.map((s) => (
                  <option value={s} key={s}>{s}</option>
                ))}
              </select>
              <p className="field-hint">Choosing “Active” records the start date automatically.</p>
            </div>
            <div className="field">
              <label htmlFor={`c-${customer.id}-maint-amount`}>
                Monthly Maintenance &amp; Support ($/month)
              </label>
              <input
                id={`c-${customer.id}-maint-amount`}
                inputMode="decimal"
                value={form.maintenanceAmount}
                onChange={set("maintenanceAmount")}
              />
              <p className="field-hint">
                Current: {money(customer.maintenance_amount)}/mo — per-customer override of the plan price.
              </p>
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

/* ---- Billable extras (per customer, separate from the monthly fee) ---- */

function BillableWorkSection({
  customer,
  reload,
}: {
  customer: CustomerDTO;
  reload: () => Promise<void>;
}) {
  const [work, setWork] = useState<BillableWorkDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [addForm, setAddForm] = useState({
    description: "",
    amount: "49",
    status: "Quoted",
    performedOn: "",
    notes: "",
  });
  const [adding, setAdding] = useState(false);

  async function loadWork() {
    try {
      const res = await fetch(`/api/internal/work?customerId=${encodeURIComponent(customer.id)}`);
      if (!res.ok) throw new Error("bad response");
      const data = (await res.json()) as { work?: BillableWorkDTO[] };
      setWork(data.work ?? []);
    } catch {
      setError("Could not load billable work.");
    }
  }

  function onToggle(e: React.ToggleEvent<HTMLDetailsElement>) {
    if (e.target.open && work === null) void loadWork();
  }

  async function addItem(e: { preventDefault: () => void }) {
    e.preventDefault();
    setError(null);
    const cents = dollarsToCents(addForm.amount);
    if (cents === null) {
      setError("Amount must be a dollar amount.");
      return;
    }
    setAdding(true);
    try {
      const res = await fetch("/api/internal/work", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: Number(customer.id),
          description: addForm.description.trim(),
          amount: cents,
          status: addForm.status,
          performedOn: addForm.performedOn || null,
          notes: addForm.notes,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error ?? "Could not record the work.");
        return;
      }
      setAddForm({ description: "", amount: "49", status: "Quoted", performedOn: "", notes: "" });
      await loadWork();
      await reload(); // refresh the two figures on the card
    } catch {
      setError("Could not record the work. Please try again.");
    } finally {
      setAdding(false);
    }
  }

  const count = customer.extra_work_count;

  return (
    <details className="work-section" onToggle={onToggle}>
      <summary>
        Billable work — extras {money(customer.extra_work_total)} ({count} {count === 1 ? "item" : "items"})
      </summary>
      {error && <p className="field-error show">{error}</p>}
      {work === null ? (
        <p className="admin-note">Loading billable work…</p>
      ) : work.length === 0 ? (
        <p className="admin-note">
          No billable extras yet. One-off jobs ($49–$199 ladder) are tracked here, never inside the
          Monthly Maintenance &amp; Support fee.
        </p>
      ) : (
        <ul className="work-list">
          {work.map((item) => (
            <WorkItem
              key={item.id}
              item={item}
              onChanged={async () => {
                await loadWork();
                await reload();
              }}
            />
          ))}
        </ul>
      )}
      <form className="work-add" onSubmit={addItem}>
        <div className="internal-grid work-add-grid">
          <div className="field">
            <label htmlFor={`w-${customer.id}-desc`}>New work description</label>
            <input
              id={`w-${customer.id}-desc`}
              maxLength={200}
              placeholder="Extra service call, new page, integration…"
              value={addForm.description}
              onChange={(e) => setAddForm((f) => ({ ...f, description: e.target.value }))}
            />
          </div>
          <div className="field">
            <label htmlFor={`w-${customer.id}-amount`}>Amount ($)</label>
            <input
              id={`w-${customer.id}-amount`}
              inputMode="decimal"
              value={addForm.amount}
              onChange={(e) => setAddForm((f) => ({ ...f, amount: e.target.value }))}
            />
            <p className="field-hint">Ladder $49–$199</p>
          </div>
          <div className="field">
            <label htmlFor={`w-${customer.id}-status`}>Status</label>
            <select
              id={`w-${customer.id}-status`}
              value={addForm.status}
              onChange={(e) => setAddForm((f) => ({ ...f, status: e.target.value }))}
            >
              {BILLABLE_STATUSES.map((s) => (
                <option value={s} key={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`w-${customer.id}-date`}>Performed on</label>
            <input
              id={`w-${customer.id}-date`}
              type="date"
              value={addForm.performedOn}
              onChange={(e) => setAddForm((f) => ({ ...f, performedOn: e.target.value }))}
            />
          </div>
        </div>
        <div className="internal-actions">
          <button type="submit" className="btn-secondary" disabled={adding}>
            {adding ? "Recording…" : "Add billable work"}
          </button>
        </div>
      </form>
    </details>
  );
}

function WorkItem({
  item,
  onChanged,
}: {
  item: BillableWorkDTO;
  onChanged: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function patch(body: Record<string, unknown>) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/internal/work/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error ?? "Could not save.");
        return;
      }
      await onChanged();
    } catch {
      setError("Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="work-item">
      <div className="work-row">
        <span className="work-desc">{item.description}</span>
        <span className="work-amount">{money(item.amount)}</span>
        <select
          aria-label={`Status of ${item.description}`}
          value={item.status}
          disabled={saving}
          onChange={(e) => void patch({ status: e.target.value })}
        >
          {BILLABLE_STATUSES.map((s) => (
            <option value={s} key={s}>{s}</option>
          ))}
        </select>
      </div>
      <p className="work-meta">
        {item.performed_on ? `Performed ${item.performed_on}` : "Not performed yet"}
        {item.notes ? ` · ${item.notes}` : ""}
      </p>
      {error && <p className="field-error show">{error}</p>}
    </li>
  );
}

/** Renders the customer's homepage inline (no lead capture in previews). */
function PreviewBlock({ preview }: { preview: CustomerPreview }) {
  return <Homepage cfg={preview.siteConfig} preview />;
}
