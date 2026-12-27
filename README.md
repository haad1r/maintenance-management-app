# HIC Maintenance

A full-stack maintenance management web app (a CMMS), built for the facilities team of the Husseini Islamic Center in Orlando, Florida. Staff use it to track work orders, requests, assets, parts and purchasing for their building, on a computer or as an app on their phone.

![Sign-in page](docs/screenshots/signin.png)

| Work orders | On a phone | A printed QR label |
|---|---|---|
| ![Work orders list](docs/screenshots/app.png) | ![Phone sign-in](docs/screenshots/phone.png) | ![QR label](docs/screenshots/label.png) |

*The screenshots use the app's invented sample data.*

## What it does

- **Work orders:** assign people and teams, priorities, due dates, recurring schedules, checklists and procedures, time and cost tracking, comments, photos and files, and a full history of every change.
- **Requests:** a public request portal and QR codes, so anyone in the building can report a problem without an account. Staff approve requests and turn them into work orders.
- **Assets and locations:** a tree of locations and assets, downtime tracking, meters with readings, and maintenance plans that create work orders on a schedule or when a meter passes a limit.
- **Parts and purchasing:** stock by location, low-stock alerts, purchase orders with approval, and vendors.
- **Customers and quotes:** quotes that customers can open, sign and accept online.
- **Reporting:** dashboards, charts, saved reports, and exports to CSV and PDF, sent by email on a schedule.
- **Automations:** "when this happens, do that" rules, webhooks and API keys for other programs.
- **Imports:** bring existing data across from CSV exports, with column matching, a preview of problems and re-runnable updates.
- **People and permissions:** roles, teams, invitations, sign-in emails and password resets.
- **Phones:** an installable app (PWA) with its own phone layout, a camera scanner for QR codes and barcodes, and push notifications.
- **Live updates:** lists and records update on every open screen as soon as anyone changes something.

## How it is built

| Part | Technology |
|---|---|
| Language | TypeScript throughout, one shared set of types and validation for the server and the web app |
| Web app | React 19, React Router, TanStack Query, Tailwind CSS 4, Vite |
| Server | Node.js 22+, Fastify 5, Zod |
| Database | PostgreSQL with Drizzle ORM and migrations; PGlite (Postgres in WebAssembly) on a developer's computer, so it runs with no setup |
| Sign-in | better-auth: sessions, password resets, roles and permissions checked on the server |
| Files | Photos are shrunk on upload with sharp; files go to the local disk or to S3-compatible storage |
| Email and push | SMTP with a queue and retries; Web Push for phones |
| Live updates | Server-sent events |
| Tests | Vitest (server and web), Playwright (end-to-end, accessibility and phone layouts) |
| Hosting | One Node.js process behind nginx, with HTTPS from Let's Encrypt; a script sets up an Ubuntu server from scratch |

Some details:

- **Every record belongs to an organization,** and every query on the server is scoped to the signed-in person's organization and checked against their role.
- **Every change is recorded** in an activity history, which also drives live updates, notifications, automations and webhooks.
- **Around 900 tests** across about 115 test files, from single functions to whole flows in a real browser, including keyboard use and colour contrast.
- **Backups and restore** of the database and files are built in, along with commands to move the database and files between machines.

## Try it on your computer

You need **Node.js 22 or newer**.

```
npm install
npm run seed
npm run dev
```

Then open <http://localhost:5173> and sign in with `sam@example.com` and the password `sample password`. The sample data is an invented community center with people, locations, assets, work orders, parts and more. Nothing leaves your computer and no real emails are sent.

To run the tests:

```
npm test
npm run test:e2e
```

## Going live

- [`docs/going-live.md`](docs/going-live.md): the database (Supabase), file storage, email, backups and settings.
- [`docs/server-setup.md`](docs/server-setup.md): putting it on a server, with [`deploy/setup.sh`](deploy/setup.sh) and [`deploy/update.sh`](deploy/update.sh).
- [`docs/api.md`](docs/api.md): the API for other programs.

## License

Copyright the author. All rights reserved. The code is published to be read; please ask before using it.
