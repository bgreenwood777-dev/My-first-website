/**
 * The shared homepage renderer.
 *
 * Rendered identically by the public route ("/") and by the internal
 * customer preview. With `preview` unset the markup is exactly what the
 * public homepage has always rendered; with `preview` set the lead-capture
 * form is replaced by a note (a preview must not collect leads) and the
 * caller is expected to label the page as an internal preview.
 */
import { useState, type CSSProperties, type ReactNode } from "react";

import type { PublicConfig, SiteConfig } from "~/types";

const SERVICE_ICONS: ReactNode[] = [
  /* AC Repair */ <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v6M12 15v6M3 12h6M15 12h6" /><circle cx="12" cy="12" r="3.2" /><path d="M6.2 6.2l3.1 3.1M14.7 14.7l3.1 3.1M17.8 6.2l-3.1 3.1M9.3 14.7l-3.1 3.1" /></svg>,
  /* Heating */ <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c1.8 2.4 4.5 4.6 4.5 8.2a4.5 4.5 0 0 1-9 0C7.5 7.6 10.2 5.4 12 3z" /><path d="M8 20h8M9.5 17h5" /></svg>,
  /* Installation */ <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" /><circle cx="12" cy="12" r="3.5" /><path d="M12 4v2M12 18v2M4 12h2M18 12h2" /></svg>,
  /* Maintenance */ <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6.5a4 4 0 0 0-5.6 5L4 16.4V20h3.6l4.9-4.9a4 4 0 0 0 5-5.6L14.6 12l-2.6-2.6 2.5-2.9z" /></svg>,
  /* Emergency */ <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12L13 2z" /></svg>,
];

export function Homepage({ cfg, preview }: { cfg: SiteConfig; preview?: boolean }) {
  const colorsStyle = {
    "--primary": cfg.colors.primary,
    "--accent": cfg.colors.accent,
  } as CSSProperties;

  return (
    <div style={colorsStyle}>
      {cfg.demoMode && <div className="demo-banner">Demo website — sample business configuration.</div>}

      <header className="site-header">
        <a className="brand" href="#top" aria-label="Home">
          {cfg.logoUrl ? (
            <span className="brand-mark" aria-hidden="true">
              <img className="brand-logo" src={cfg.logoUrl} alt="" />
            </span>
          ) : (
            <span className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 32 32" width="34" height="34" aria-hidden="true">
                <rect width="32" height="32" rx="7" className="mark-bg" />
                <path d="M6 22l6-9 4 6 3-4 7 7z" className="mark-peak" />
              </svg>
            </span>
          )}
          <span className="brand-name">{cfg.name}</span>
        </a>
        <nav className="site-nav" aria-label="Main">
          <a href="#services">Services</a>
          <a href="#reviews">Reviews</a>
          <a href="#request" className="nav-cta">Get a Free Estimate</a>
        </nav>
        <a className="btn btn-call" href={cfg.phoneHref}>{cfg.phoneDisplay}</a>
      </header>

      <main id="top">
        {/* Hero — the photo background only renders when media.hero is set */}
        <section
          className={cfg.media.hero ? "hero hero-photo" : "hero"}
          style={
            cfg.media.hero
              ? { backgroundImage: `url("${cfg.media.hero.replace(/"/g, "%22")}")` }
              : undefined
          }
        >
          <div className="container hero-inner">
            <h1>{cfg.hero.headline}</h1>
            <p className="hero-sub">{cfg.hero.subhead}</p>
            <div className="hero-ctas">
              <a className="btn btn-primary" href="#request">
                {cfg.content.cta?.primary ?? "Get a Free Estimate"}
              </a>
              <a className="btn btn-ghost" href={cfg.phoneHref}>{cfg.phoneDisplay}</a>
            </div>
          </div>
        </section>

        {/* Services */}
        <section className="section" id="services">
          <div className="container">
            <p className="eyebrow">What we do</p>
            <h2>Services</h2>
            <p className="section-sub">
              Five core services, one call. Every job starts with a free, no-pressure estimate.
            </p>
            <div className="cards services-grid-5">
              {cfg.services.map((svc, i) => (
                <article className="card service-card" key={svc.title}>
                  <div className="service-icon">{SERVICE_ICONS[i % SERVICE_ICONS.length]}</div>
                  <h3>{svc.title}</h3>
                  <p>{svc.blurb}</p>
                  {cfg.content.serviceDetails[svc.title] && (
                    <p className="service-detail">{cfg.content.serviceDetails[svc.title]}</p>
                  )}
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Trust strip */}
        <section className="trust-strip" id="trust">
          <div className="container trust-inner">
            {cfg.trust.map((t) => (
              <span className="trust-item" key={t.label}>{t.label}</span>
            ))}
          </div>
        </section>

        {/* Photo gallery — only when media.gallery has photos */}
        {cfg.media.gallery.length > 0 && (
          <section className="section" id="gallery">
            <div className="container">
              <p className="eyebrow">Our work</p>
              <h2>Recent Jobs</h2>
              <div className="cards gallery-grid">
                {cfg.media.gallery.map((src, i) => (
                  <figure className="gallery-item" key={`${i}-${src}`}>
                    <img src={src} alt={`Recent job ${i + 1}`} loading="lazy" />
                  </figure>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* About — only when content.about or media.about is set */}
        {(cfg.content.about || cfg.media.about) && (
          <section className="section" id="about">
            <div className="container about-inner">
              {cfg.media.about && (
                <img
                  className="about-photo"
                  src={cfg.media.about}
                  alt={`About ${cfg.shortName ?? cfg.name}`}
                  loading="lazy"
                />
              )}
              {cfg.content.about && (
                <div className="about-copy">
                  <p className="eyebrow">About us</p>
                  <h2>Why Homeowners Choose {cfg.shortName ?? cfg.name}</h2>
                  <Paragraphs text={cfg.content.about} />
                </div>
              )}
            </div>
          </section>
        )}

        {/* Testimonials */}
        <section className="section section-alt" id="reviews">
          <div className="container">
            <p className="eyebrow">Reviews</p>
            <h2>What Homeowners Say</h2>
            {cfg.demoMode && (
              <p className="section-sub">
                Sample reviews shown for demonstration — replace with your real customer reviews.
              </p>
            )}
            <div className="cards">
              {cfg.testimonials.map((t) => (
                <article className="card review-card" key={t.name}>
                  <p className="review-quote">“{t.quote}”</p>
                  <div className="review-meta">
                    <span className="review-who">
                      {t.name} <span className="review-city">· {t.city}</span>
                    </span>
                    {(cfg.demoMode || cfg.testimonialsAreSamples) && <span className="chip">Sample</span>}
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ — only when content.faq has entries */}
        {cfg.content.faq.length > 0 && (
          <section className="section" id="faq">
            <div className="container">
              <p className="eyebrow">FAQ</p>
              <h2>Common Questions</h2>
              <div className="faq-list">
                {cfg.content.faq.map((entry) => (
                  <details className="faq-item" key={entry.q}>
                    <summary>{entry.q}</summary>
                    <p>{entry.a}</p>
                  </details>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Request service */}
        <section className="section" id="request">
          <div className="container request-inner">
            <div className="request-copy">
              <p className="eyebrow">Request service</p>
              <h2>{cfg.content.cta?.primary ?? "Get a Free Estimate"}</h2>
              <p className="section-sub">
                Tell us what you need and we'll call you back — usually within one business hour.
              </p>
              <ul className="request-points">
                <li>No obligation, no pressure</li>
                <li>Upfront, flat-rate pricing</li>
                <li>Same-day appointments available</li>
              </ul>
              <a className="request-phone" href={cfg.phoneHref}>Call {cfg.phoneDisplay}</a>
            </div>
            {preview ? <PreviewFormNote /> : <LeadForm cfg={cfg} />}
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container footer-grid">
          <div>
            <p className="footer-brand">{cfg.name}</p>
            <p className="footer-tag">{cfg.content.footerText ?? cfg.tagline}</p>
            {cfg.demoMode && (
              <p className="demo-note">Demo website — sample business configuration.</p>
            )}
          </div>
          <div>
            <p className="footer-head">Contact</p>
            <a href={cfg.phoneHref}>{cfg.phoneDisplay}</a>
            <br />
            <a href={`mailto:${cfg.email}`}>{cfg.email}</a>
          </div>
          <div>
            <p className="footer-head">Service areas</p>
            <p>{cfg.serviceAreas.join(" · ")}</p>
          </div>
        </div>
        <div className="container footer-legal">
          <span>© {new Date().getFullYear()} {cfg.name}</span>
          {cfg.demoMode && <span> · Demo content shown for demonstration purposes.</span>}
        </div>
      </footer>
    </div>
  );
}

/** Shown instead of the lead form inside an internal preview. */
function PreviewFormNote() {
  return (
    <div className="preview-form-note">
      <strong>Lead form disabled in preview.</strong>
      <p style={{ margin: "6px 0 0" }}>
        Previews never collect leads. On the customer's own deployment the Request Service form
        feeds their dashboard.
      </p>
    </div>
  );
}

/* ---- Free-form page content helpers ---- */

/** Renders an about body as paragraphs — blank line separated. */
function Paragraphs({ text }: { text: string }) {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  return (
    <>
      {paragraphs.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </>
  );
}

/* ---- Request Service form ---- */

function LeadForm({ cfg }: { cfg: PublicConfig }) {
  const [values, setValues] = useState({
    name: "",
    phone: "",
    email: "",
    address: "",
    service: "",
    company: "", // honeypot
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [failed, setFailed] = useState(false);

  const set = (field: keyof typeof values) => (e: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [field]: e.target.value }));

  function validate(): boolean {
    const next: Record<string, string> = {};
    if (!values.name.trim()) next.name = "Please enter your name.";
    if (!values.phone.trim() || values.phone.replace(/\D/g, "").length < 7)
      next.phone = "Please enter a valid phone number.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim()))
      next.email = "Please enter a valid email address.";
    if (!values.address.trim()) next.address = "Please enter the service address.";
    if (!values.service) next.service = "Please choose a service.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function submit(e: { preventDefault: () => void }) {
    e.preventDefault();
    setSent(false);
    setFailed(false);
    if (!validate()) return;
    setSending(true);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.name.trim(),
          phone: values.phone.trim(),
          email: values.email.trim(),
          address: values.address.trim(),
          service: values.service,
          company: values.company, // honeypot
        }),
      });
      if (res.status === 400) {
        const data = (await res.json()) as { errors?: Record<string, string> };
        setErrors(data.errors ?? {});
        return;
      }
      if (!res.ok) throw new Error("network");
      setSent(true);
      setValues({
        name: "",
        phone: "",
        email: "",
        address: "",
        service: "",
        company: "",
      });
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  }

  const errorFor = (field: string) =>
    errors[field] ? <p className="field-error show">{errors[field]}</p> : <p className="field-error" />;

  return (
    <form className="request-form" noValidate onSubmit={submit}>
      <input
        type="text"
        name="company"
        className="hp-field"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        value={values.company}
        onChange={set("company")}
      />

      <div className="field">
        <label htmlFor="fld-name">Full name <span className="req">*</span></label>
        <input
          id="fld-name"
          name="name"
          type="text"
          autoComplete="name"
          required
          maxLength={120}
          placeholder="Jane Smith"
          value={values.name}
          onChange={set("name")}
          className={errors.name ? "invalid" : ""}
        />
        {errorFor("name")}
      </div>

      <div className="field-row">
        <div className="field">
          <label htmlFor="fld-phone">Phone <span className="req">*</span></label>
          <input
            id="fld-phone"
            name="phone"
            type="tel"
            autoComplete="tel"
            required
            maxLength={40}
            placeholder="(555) 555-0100"
            value={values.phone}
            onChange={set("phone")}
            className={errors.phone ? "invalid" : ""}
          />
          {errorFor("phone")}
        </div>
        <div className="field">
          <label htmlFor="fld-email">Email <span className="req">*</span></label>
          <input
            id="fld-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={200}
            placeholder="jane@example.com"
            value={values.email}
            onChange={set("email")}
            className={errors.email ? "invalid" : ""}
          />
          {errorFor("email")}
        </div>
      </div>

      <div className="field">
        <label htmlFor="fld-address">Service address <span className="req">*</span></label>
        <input
          id="fld-address"
          name="address"
          type="text"
          autoComplete="street-address"
          required
          maxLength={300}
          placeholder="123 Main St, City"
          value={values.address}
          onChange={set("address")}
          className={errors.address ? "invalid" : ""}
        />
        {errorFor("address")}
      </div>

      <div className="field">
        <label htmlFor="fld-service">Type of service needed <span className="req">*</span></label>
        <select
          id="fld-service"
          name="service"
          required
          value={values.service}
          onChange={set("service")}
          className={errors.service ? "invalid" : ""}
        >
          <option value="">Select a service…</option>
          {cfg.services.map((svc) => (
            <option value={svc.title} key={svc.title}>{svc.title}</option>
          ))}
        </select>
        {errorFor("service")}
      </div>

      <button type="submit" className="btn btn-primary btn-submit" disabled={sending}>
        {sending ? "Sending…" : "Request My Free Estimate"}
      </button>
      <p className="form-note">We only use your info to contact you about your request.</p>

      {failed && (
        <p className="field-error show" style={{ textAlign: "center" }}>
          Sorry — we could not send your request. Please call us instead.
        </p>
      )}
      {sent && (
        <div className="form-success" role="status">
          <strong>Request received!</strong>
          <p>Thanks — we have your details and will call you shortly to confirm your free estimate.</p>
        </div>
      )}
    </form>
  );
}
