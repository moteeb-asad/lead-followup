# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- npm workspaces setup with `apps/web`: React, Vite, TypeScript, Tailwind CSS, React Router and TanStack Query.
- Routes: the public lead form at `/form`, and the admin area at `/admin` with dashboard, leads and lead detail pages (placeholders until the API exists).
- `src/lib/api.ts`, a fetch helper that sends the session cookie.
- Project docs: `AGENTS.md`, `docs/PLAN.md` and decision records 0001 to 0004.
- Login page design: a split screen with the product panel on the left and the login form on the right, with a show/hide password toggle.
- Lead form design: a "request a quote" page with a three-step intro, the form styled as a ticket, service choice buttons and a hidden honeypot field.
- Admin login: the login form signs in through the API and shows its errors, the admin area sends anyone without a session to the login page, and a Log out button ends the session.
- Admin shell design: a dark sidebar with Dashboard and Leads links, and a header with the breadcrumb, a search box, the signed-in email and Log out.
- Dashboard design: key numbers, a leads-per-day chart, the outbox panel and recent leads, showing sample data until the stats API exists.
- Leads list design: status and source filters, a table with status and auto-reply badges, and pagination, showing sample data until the leads API exists.
- Lead detail design: contact details and message, a timeline of the lead's events, a status picker and a reply form, showing a sample lead until the leads API exists.
- API for one lead: `GET /api/leads/:id` returns it with its timeline, and `PATCH /api/leads/:id` changes its status (new to contacted or lost, contacted to won or lost) and records who did it.
- Settings design at `/admin/settings`, linked from the sidebar: the automation rule, lead sources with the webhook secret, the template editor, account and data panels, all static until the settings API exists.
- Lead form submits to the API and saves the lead. Every rule is checked with a zod schema, browser validation is off, errors show under each field, and the send button stays disabled until the form is valid. A request that takes longer than 15 seconds is cancelled, and the same enquiry (same email, service and message) is only ever saved once.
- Leads page shows the real leads from the database, newest first, 20 to a page. The status and source filters and the page number are kept in the URL, and the page has loading, empty and error states. Status counts and the received filter are gone for now: the API has neither.
- Lead detail page header shows the real lead and changes its status, asking first before won or lost. The other panels still show sample data.
- An admin page that crashes shows an error message and keeps the sidebar.
- Leads table has an Urgency column. It shows "Not rated" for every lead until the API sends an urgency.
