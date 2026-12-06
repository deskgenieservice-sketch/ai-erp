# AI-ERP

**English** | [简体中文](README.zh-CN.md)

**An AI-native, open-source ERP for companies that operate across borders** — multi-company and multi-currency accounting, configurable approval workflows, industry packs, and an AI copilot that only sees what the user is allowed to see.

Built for groups whose headquarters and subsidiaries sit in different countries (for example, a Chinese parent with subsidiaries in Nigeria or Ghana), each keeping its own books in its own currency. Ships with a **Nigeria country pack** (VAT, WHT, PAYE, CIT, capital allowances, e-invoicing data layer) — a market the big open-source ERPs barely cover.

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![UI](https://img.shields.io/badge/UI-English%20%7C%20中文-green)

![AI approval assistant: the system flags a 14.6% price deviation, then the AI summarises risks and recommends asking for justification](docs/images/ai-review.png)
<sub>Approving a purchase order: system checks are computed in code, the AI review explains them and suggests what to do. Demo data is fictional.</sub>

> **Project status:** actively developed by a single maintainer. The feature set is broad and covered by end-to-end test scripts, but it has not yet been battle-tested in large production deployments. Try it, break it, and open issues.

---

## Highlights

### Multi-country, multi-company accounting
- **One group, many legal entities.** Set up a parent and its subsidiaries in a single form; each subsidiary keeps **independent books** in its local functional currency.
- **Base currency ≠ functional currency.** Every account book has its own functional currency, accounting standard, fiscal-year start month and tax jurisdiction; FX rates are looked up by date with direct → inverse → cross-rate fallback.
- **CAS and IFRS statements**, a group reporting currency, period-end FX revaluation, and reclassification of AR/AP balances by direction.
- **"Books that reconcile."** Failed voucher generation is recorded instead of silently skipped; month-end close checks for missing vouchers, orphan vouchers and sub-ledger vs. general-ledger differences (inventory, fixed assets).
- Cashier, bank-statement import and matching, AR/AP aging and settlement, fixed assets and depreciation, cash-flow statement, fund plans, budgets and financial alerts.

![A Nigerian parent company with a Ghanaian subsidiary, each with its own departments](docs/images/orgs.png)

### Nigeria country pack
- Tax codes with **effective date ranges** (including the 2024 withholding-tax regulations), VAT returns, WHT, PAYE, CIT + development levy.
- **Company tax profile** that auto-classifies small company / VAT registration / e-invoicing tier from last year's turnover and assets.
- **Tax calendar with alerts** for upcoming and overdue filings.
- **Capital allowance schedule** and **annual tax computation** (NTA 2025 rates), plus a one-click **annual filing pack** in Excel (trial balance, GL detail, asset register, VAT/WHT/PAYE summaries).
- **E-invoicing data layer**: UBL / BIS Billing 3.0 style payloads, statutory-field checks, pluggable access-point adapter (manual or webhook), IRN and QR storage.
- Country packs are a plug-in framework: adding another country means adding one file of parameters and deadline rules.

![Nigeria tax profile and filing calendar with overdue and upcoming deadlines](docs/images/tax-calendar.png)

> Tax parameters ship with their sources and a *pending / confirmed* status — have a local accountant confirm them before relying on the numbers. **This software is not tax advice.**

### AI copilot with real permission boundaries
- Works with **any OpenAI-compatible endpoint** — a cloud API or a local model via Ollama — with automatic fallback to a backup model.
- **Smart form filling:** paste text, a photo, a PDF or a spreadsheet into the assistant and it fills the current document; filled fields are highlighted for review and missing required fields are flagged.
- **Invoice recognition** (multimodal for images, text layer for PDFs).
- **Approval assistant:** the system first computes red / yellow / green checks in code (not by the model), then the AI summarises attachments, earlier comments and company policy into risks and a recommendation.
- **Knowledge base (RAG)** with hybrid vector + keyword retrieval and citations; the user manual itself is indexed, so "how do I submit an expense claim?" just works.
- **Natural-language data queries:** the model produces a query *description*, never SQL; the server compiles it from a whitelist into parameterised, read-only SQL with a 5-second timeout and the user's row- and field-level permissions applied.
- **The AI only ever sees data the current user is permitted to see**, and it only suggests — nothing is saved without user confirmation and server-side validation.

### Workflow and collaboration
- **Generic document engine** (inspired by ERPNext's DocType): declare a document type once and get forms, lists, approvals, numbering, push-down to the next document, linked-document tracing, attachments, printing and export.
- **Approval workflows** with conditional branches, add-signers, transfer, send-back, and CC with read tracking; approval amounts are compared in a common currency across companies.
- In-document discussion with @mentions, a message center, instant messaging with audio/video calls (Jitsi), email notifications and webhooks.
- Global search that respects data permissions, analytics dashboards with AI commentary, custom fields without code.

### Permissions and security
- Four layers: **function permissions, data scopes** (self / department / company / all), **field permissions** (e.g. warehouse staff never see prices) and per-document access checks.
- Optional **separation of duties** for administrators (system admin / security admin / auditor), account lockout, forced password changes and a full audit log.

### Modular by industry
Core features are always on; everything else is a module that can be enabled per company.

| Area | Modules |
|---|---|
| Always on | General ledger & treasury, organisation & HR, workflow & OA, messaging, contract register, knowledge base & AI, country packs |
| General | Supply chain (purchasing, inventory, transfers, stock counts), sales, marketing & service tickets, payroll, staff dormitories, vehicles, attendance |
| Engineering | Projects, main & sub-contracts, BOQ and progress valuations, variations, site logs, quality & safety, close-out, retention, labour crews & equipment |
| International trade | Logistics tracking, commissions, export tax rebates |
| Manufacturing | BOM / recipes, work orders, MRP, subcontracting, job reporting and cost allocation |
| Retail & hospitality | Stores, members & stored value, daily settlement, price lists & promotions, central kitchen, group catering, hotel night audit |
| Transport | Fleet & licences, freight rates, waybills and dispatch, trip costs, maintenance, per-trip profit |

Industry packs live in their own directories and plug into the core through registration APIs; the core never imports an industry package, and `pnpm pack:check --drill` proves it by deleting each pack and type-checking the core.

### Getting started and operations
- **Quick setup:** company name, country and industry in one form → recommended modules, departments, positions and roles are created; paste a staff list to create accounts in bulk.
- **Daily backups**, restore from the web UI (super-admin only, with an automatic pre-restore backup and rollback on failure), factory reset, and a **go-live health check**.
- **English and Chinese UI**, including server-side messages and the user manual (a few newer AI pages still show some Chinese labels; fixes welcome).

---

## Tech stack

| Layer | Stack |
|---|---|
| Frontend | React 19, TypeScript, Vite, Ant Design 6, Tailwind (utilities only), react-i18next |
| Backend | NestJS 11, Prisma 6, PostgreSQL 16 with pgvector |
| AI | Any OpenAI-compatible chat API; optional embedding model (e.g. `bge-m3`) for vector search |
| Deployment | Docker Compose (single app container + database), any reverse proxy for HTTPS |

Roughly 80k lines of TypeScript, 240 database tables and about 80 end-to-end test scripts.

## Quick start (development)

Requirements: Node.js 22, pnpm, Docker.

```bash
git clone https://github.com/deskgenieservice-sketch/ai-erp.git
cd ai-erp
cp .env.example .env      # change JWT_SECRET before any real use
pnpm install
pnpm db:up                # PostgreSQL + pgvector in Docker (port 5433)
pnpm db:migrate           # apply migrations
pnpm db:seed              # demo company, users and documents
pnpm dev                  # API on :3100, web on :5180
```

Open http://127.0.0.1:5180 and switch the language to English on the login page. All demo accounts use the password `Demo@123`:

| Account | Role | What to try |
|---|---|---|
| `admin` | Super admin | Everything (disable in production) |
| `zhangsan` | Employee | Expense claims, attachments, @mentions |
| `lisi` | Department manager | Approvals, department dashboards |
| `sunjiu` | Trade sales rep | Sales contract → purchase → receipt → delivery → payment |
| `zhengshiyi` | Warehouse keeper | Inventory — prices are hidden by field permissions |
| `wangwu` | Accountant | Finance review, vouchers, master data |
| `zhoushi` | Executive | Company-wide analytics |
| `sysadmin` / `secadmin` / `auditor` | Separated admin roles | Users & settings / roles / audit log |

## Production deployment

```bash
cp .env.production.example .env.production   # database password, JWT_SECRET, timezone, APP_URL, SMTP...
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml exec \
  -e INIT_COMPANY_NAME="Your Company Ltd" -e INIT_COMPANY_NAME_EN="Your Company Ltd" \
  -e INIT_BASE_CURRENCY=USD \
  app sh -c "cd apps/server && npx tsx prisma/seed.ts --prod"
```

Migrations run automatically on start-up and the app listens on `127.0.0.1:3100`; put a reverse proxy such as Caddy in front for HTTPS. The production seed creates only one company, an `admin` account (its initial password is printed once) and the built-in roles, workflows, chart of accounts and tax codes — no demo data. After logging in, the quick-setup wizard walks you through the rest.

See [docs/DEPLOY.md](docs/DEPLOY.md) for the full go-live checklist (currently in Chinese).

## Connecting an AI model

Set these in `.env` (or `.env.production`) and restart the server:

```bash
AI_BASE_URL=https://api.deepseek.com/v1   # or http://<ollama-host>:11434/v1
AI_MODEL=deepseek-chat                    # or any local model served by Ollama
AI_API_KEY=sk-...                         # any non-empty value for Ollama
EMBED_BASE_URL=                           # optional: embedding endpoint for vector search
EMBED_MODEL=                              # e.g. bge-m3; keyword search is used if empty
```

Administrators can also change the endpoint and model under **Settings → AI**. API keys are read from environment variables only — they are never stored in the database or sent to the browser. Without an AI model, every business feature still works; only the assistant features are unavailable.

## Project structure

```
apps/server/src
  core/        module & document registries, data scopes, domain events, numbering, audit
  modules/     auth, iam, workflow, docengine, finance, ai, kb, ... and one folder per industry pack
apps/web/src
  i18n/        en-US / zh-CN language packs
  layout/      main shell, tabs, AI assistant
  modules/     front-end module registry and pages
docs/
  ARCHITECTURE.md   design overview, permissions, AI, accounting, country & industry packs
  manual/en-US/     end-user manual (also indexed into the in-app knowledge base)
scripts/            backup / restore / factory reset and end-to-end test scripts
```

## Documentation

- **User manual (English):** [docs/manual/en-US](docs/manual/en-US)
- **Architecture and design notes:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/INDUSTRY-PACKS-DESIGN.md](docs/INDUSTRY-PACKS-DESIGN.md), [docs/NEW-INDUSTRY-GUIDE.md](docs/NEW-INDUSTRY-GUIDE.md)

The design documents are currently written in Chinese; English translations are welcome contributions.

## Contributing

Bug reports, questions and ideas are welcome in [Issues](https://github.com/deskgenieservice-sketch/ai-erp/issues). For anything larger than a small fix, please open an issue first so we can agree on the approach. Country packs and translations are especially welcome.

This is a personal project maintained in spare time, so response times may vary.

## License

[GNU Affero General Public License v3.0](LICENSE). If you run a modified version as a network service, you must make your modified source code available to its users.
