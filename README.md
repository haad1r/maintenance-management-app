# HIC Maintenance

A full-stack maintenance management web app (a CMMS), built for the facilities team of the Husseini Islamic Center in Orlando, Florida. Staff use it to track work orders, requests, assets, parts, purchasing and reports for their building, on a computer or as an app on their phone.

I designed, built, tested and deployed it on my own, from an empty folder to a live server.

![Work orders](docs/screenshots/01-work-orders.png)

*All screenshots use the app's invented sample data: a made-up "Harbor Community Center".*

## At a glance

- **About 38,000 lines of TypeScript** for the app and 15,000 lines of tests.
- **909 automated tests** in 117 files, from single functions to whole flows in a real browser.
- **240+ API endpoints**, 40 server modules and 34 database migrations.
- **Live in production** on a cloud server I set up and secured myself, with HTTPS, email, backups and one-command updates.

## Contents

- [Feature tour](#feature-tour)
- [On a phone](#on-a-phone)
- [How it is built](#how-it-is-built)
- [Running it in production](#running-it-in-production)
- [Testing](#testing)
- [Try it on your computer](#try-it-on-your-computer)

## Feature tour

### Work orders

Assign people and teams, set priorities and due dates, repeat on a schedule, attach checklists and procedures, track time and costs, add comments, photos and files, and see a full history of every change. Lists can be filtered, sorted, grouped and saved as views. A work order can be shared with someone outside the app through a link.

### Requests and the request portal

Anyone in the building can report a problem without an account: through a public portal, or by scanning a QR code stuck on a room or a piece of equipment. Staff approve requests and turn them into work orders, and the person who asked can be emailed as it moves along.

| Requests | The public request portal |
|---|---|
| ![Requests](docs/screenshots/02-requests.png) | ![Request portal](docs/screenshots/16-request-portal.png) |

### Assets, locations and monitoring

A tree of locations and assets, with status and downtime tracking, a work order history chart, vendors and parts for each asset, and printable QR code labels. Meters record readings such as temperatures or hours run.

| Assets | Locations | A printed QR label |
|---|---|---|
| ![Assets](docs/screenshots/03-assets.png) | ![Locations](docs/screenshots/04-locations.png) | ![QR label](docs/screenshots/21-qr-label.png) |

### Preventive maintenance

Maintenance plans create work orders on a schedule or when a meter passes a limit. Reusable procedures hold step-by-step checklists with readings, photos, signatures and pass/fail checks. Rotations share recurring work fairly between people.

| Maintenance plans | Procedures |
|---|---|
| ![Maintenance plans](docs/screenshots/09-maintenance-plans.png) | ![Procedures](docs/screenshots/08-procedures.png) |

### Parts, purchasing, customers and quotes

Stock by location with low-stock alerts, purchase orders with approval and receiving, and vendors. Quotes for customers can be opened, signed and accepted online, and printed.

| Parts inventory | Purchase orders | Quotes |
|---|---|---|
| ![Parts](docs/screenshots/05-parts.png) | ![Purchase orders](docs/screenshots/06-purchase-orders.png) | ![Quotes](docs/screenshots/07-quotes.png) |

### Reporting and dashboards

Charts of work created and completed, on-time rates, costs, time logged and asset health. Dashboards are built from widgets, and reports can be exported to CSV and PDF or emailed on a schedule.

| Reporting | A dashboard |
|---|---|
| ![Reporting](docs/screenshots/13-reporting.png) | ![Dashboard](docs/screenshots/14-dashboard.png) |

### Automations, messages and settings

- **Automations:** "when this happens, do that" rules, such as opening a work order when a cooler gets too warm.
- **Messages:** conversations between staff, with live updates.
- **Integrations:** API keys and webhooks let other programs read and change data.
- **Imports:** existing data comes across from CSV exports, with column matching, a preview of problems before anything is saved, and re-runnable updates.
- **Settings:** roles and permissions, teams, invitations, custom fields, which features are turned on, the organization's colour and logo, notification choices and an email log.

| Automations | Messages | Customizations |
|---|---|---|
| ![Automations](docs/screenshots/11-automations.png) | ![Messages](docs/screenshots/12-messages.png) | ![Settings](docs/screenshots/15-settings.png) |

## On a phone

The app installs to the home screen as a progressive web app (PWA). It has its own phone layout with a bottom bar, a camera scanner for QR codes and barcodes, and push notifications.

| Sign in | Work orders | A work order | Everything else | Scanning |
|---|---|---|---|---|
| ![Phone sign-in](docs/screenshots/22-phone-sign-in.png) | ![Phone work orders](docs/screenshots/17-phone-work-orders.png) | ![Phone work order](docs/screenshots/18-phone-work-order.png) | ![Phone menu](docs/screenshots/19-phone-more.png) | ![Phone scanner](docs/screenshots/20-phone-scan.png) |

## How it is built

| Part | Technology |
|---|---|
| Language | TypeScript throughout, with one shared set of types and validation for the server and the web app |
| Web app | React 19, React Router, TanStack Query, Tailwind CSS 4, Vite |
| Server | Node.js 22+, Fastify 5, Zod |
| Database | PostgreSQL with Drizzle ORM and migrations. On a developer's computer it uses PGlite (Postgres in WebAssembly), so it runs with no setup |
| Sign-in | better-auth: sessions, password resets and invitations, with roles and permissions checked on the server |
| Files | Photos are shrunk on upload with sharp, and files go to the local disk or to S3-compatible storage |
| Email and push | SMTP with a queue and retries, and Web Push for phones |
| Live updates | Server-sent events |
| Tests | Vitest (server and web) and Playwright (end-to-end, accessibility and phone layouts) |

Design decisions:

- **Multi-tenant from the start.** Every record belongs to an organization, and every query on the server is scoped to the signed-in person's organization and checked against their role.
- **One activity history drives everything.** Every change is recorded once, and that record feeds the history pages, live updates, notifications, automations and webhooks.
- **Safe by default.** Content-Security-Policy and other security headers, checks against requests from other websites, rate limits on sign-in, and an outbox so that no email is lost when the mail server is down.
- **Accessible.** Keyboard use, screen reader labels and colour contrast are checked in automated tests.

## Running it in production

The app runs as a single Node.js process on an Oracle Cloud server, with the database on Supabase (managed PostgreSQL). I set up and secured the server myself:

- **Ubuntu server** set up from scratch by one script, [`deploy/setup.sh`](deploy/setup.sh): Node.js, a locked-down system user, a systemd service and nginx as the reverse proxy.
- **HTTPS** with Let's Encrypt certificates that renew themselves, a redirect from http, and HSTS.
- **Hardening:**
  - SSH with keys only, no root sign-in, and fail2ban against password guessing.
  - Unused services turned off and the cloud firewall limited to the ports needed.
  - The service sandboxed by systemd, with a read-only system and private temporary files.
- **Updates** with one command, [`deploy/update.sh`](deploy/update.sh): it fetches the code, installs, builds, restarts, and checks the app is healthy.
- **Email** through SMTP with automatic retries. Administrators see a warning bar, with the reason, if emails start failing.
- **Backups and restore** of the database and files are built in, along with commands to move them between machines.
- **Branding** per organization: the logo, a photo of the building and the organization's colours on the sign-in page, the emails, the phone app icon and the printed QR labels.

The setup guides are [`docs/going-live.md`](docs/going-live.md) and [`docs/server-setup.md`](docs/server-setup.md). The API for other programs is described in [`docs/api.md`](docs/api.md).

## Testing

| Command | What it checks |
|---|---|
| `npm run typecheck` | The code fits together |
| `npm test` | 900+ tests of the server's rules and each part of the screens |
| `npm run test:e2e` | Whole flows in Google Chrome, on desktop and phone sizes, including accessibility |
| `npm run build` | The app can be packaged |

## Try it on your computer

You need **Node.js 22 or newer**.

```
npm install
npm run seed
npm run dev
```

Then open <http://localhost:5173> and sign in with `sam@example.com` and the password `sample password`. The sample data is an invented community center with people, locations, assets, work orders, parts and more. Nothing leaves your computer and no real emails are sent.

## License

Copyright the author. All rights reserved. The code is published to be read; please ask before using it.
