# eDoc

Credit administration document management: track every borrower's sanctions, securities and
documents from approval to SSC and vault, with maker/checker on every change.
Built in-house for SBAC Bank PLC and kept configurable so another bank can run it without code changes.

Built so far, following the [first-version plan](https://claude.ai/artifact/DiRQJ96uHvY11TSNZ8MESY):
**milestone 1 (Foundation)**: sign-in, users, groups and rights, audit log, setup lists, migrations and Docker;
**milestone 2 (Customers)**: the customer record with all its tabs, core banking lookup and maker/checker;
**milestones 3 to 5**: credit, documentation and SSC, vault, reminders, dashboard and reports;
**milestone 6 (UAT and go-live)**: demo data, the configurable core banking connection, Excel data migration,
backups, and the Production and DR install guide.

## What is in milestone 1

| Area | What works |
| --- | --- |
| Sign-in | eDoc passwords or Active Directory (LDAP bind). Lockout after 3 wrong passwords (setting). Forced change at first sign-in and after the expiry period. Forgot password emails a one-time link, never the password. |
| Users | Add, edit, activate/deactivate, unlock, reset password (email link or temporary password). User ID, name, branch, division, location, designation, phone, email. |
| Groups and rights | Rights per menu and action, granted to groups; per-user allow/deny exceptions. Nobody can change their own groups or rights, or the rights of a group they belong to. |
| Branch scoping | Each user sees their home branch plus extra branches given to them; groups can grant all branches. Enforced in the API. |
| Setup lists | Branches, code types and values (sector, SME, segment, economic purpose...), rating types, security types, document titles, checklist templates, reminder rules, SSC templates. |
| Maker/checker | Every setup change waits for a different user to verify it. Live values stay in use until then. Rejections need a reason. |
| Audit log | Every change, sign-in, failed sign-in and lockout, with the record before and after as JSON, user, time and IP. |
| Settings | Bank name, logo, terminology (conventional and Islamic), password rules, session length, AD switch. |

## What is in milestone 2

| Area | What works |
| --- | --- |
| Customer record | eDoc's own unique customer ID, CBS ID (or a temporary ID until activation), type, conventional or Islamic banking, home branch plus other branches, RM, group concern, TIN, BIN/VAT, trade license with expiry, registration. |
| Tabs | People and signatories (owners, directors, partners, proprietor, NID), guarantors, codes (one per customer code type), credit ratings with validity, CIB reports with classification and expiry. Sanctions and documents tabs arrive in milestones 3 and 4. |
| Core banking | "Fetch from core banking" fills the form from the CBS. It sits behind a `CbsAdapter` interface; a stand-in with test data (`CBS_ADAPTER=mock`) runs until SBAC shares its API spec. |
| Maker/checker | Draft, submit, verify or reject (with reason), withdraw. Once verified the record is locked: a change is held as a whole and replaces the verified record only when a different user verifies it. The checker sees which parts changed. |
| Branch scoping | A customer is visible to users of its home branch and of any other branch it banks with. |
| Duplicates | Same CBS ID is refused; same TIN, trade license or owner NID is flagged while typing. |
| Dashboard | Customers waiting for a checker and customers not verified yet. |

## What is in milestone 3

- Sanctions for a customer: approval reference, date and authority, sanction letter, expiry, currency and the checklist template to use later.
- Facilities and limits, with inner limits inside a main facility (one level). Facility types come from a setup list and are filtered by the customer's banking mode (conventional or Islamic). Guarantors are attached per facility.
- Securities with charge type, values and valuation, each linked to the facilities it backs. Covenants with frequency and first due date, for the whole sanction or one facility.
- Maker/checker like customers: a verified sanction is locked and a change is held until a different user verifies it. A sanction can only be verified once its customer is verified.
- Activation: needs the real CBS customer ID and the CBS account of each main facility; a checker verifies it and the sanction becomes active. Closing works the same way.
- New setup lists: facility types (11 seeded for SBAC) and covenant types (6). Rights: `sanctions.view`, `sanctions.maker`, `sanctions.checker`.

## What is in milestone 4

- One documentation checklist per verified sanction, built from a checklist template (setup list) or carried forward whole, with its files, from an earlier verified checklist of the same customer. Single lines can also be carried forward.
- Each line: document title, the facilities it covers (one document can cover several), required or not, status (pending, obtained, deferred, waived, inadequate), obtained, expiry and deferral dates, remarks. Deferral, waiver and inadequacy need a reason. Titles set up with sub-items (guarantees, insurance policies, deposits) take one sub-item per copy, and the line's status is worked out from them.
- File uploads per line and sub-item, stored in `UPLOAD_DIR` (a Docker volume by default). Size limit and allowed types are settings (`documents.max_file_mb`, `documents.allowed_types`). Verified files are archived and cannot be deleted.
- Maker/checker on the whole checklist. After verification it is locked: the maker sends an edit request, a DM approves it, and the change is held until a checker verifies it. Every verified status change is kept as history (deferrals included).
- SSC: clean only when every required line is obtained or waived; conditional lists the outstanding titles with their due dates. Wording comes from the SSC templates setup list. The maker generates it, a different user verifies and issues it, and a newer SSC replaces the older one. Printable PDF; an unverified SSC is marked "not issued".
- Rights: `documentation.view`, `documentation.maker`, `documentation.checker`, `documentation.approve_edit` (DM), `ssc.maker`, `ssc.checker`.

## What is in milestone 5

- **Vault**: a vault file is one physical packet of a checklist's documents at a vault location (new setup list). Safe-in, temporary out, return and final release are each made by a maker and verified by a checker; branches raise requisitions for a file. Every file keeps its movement register.
- **Reminders**: a separate `worker` container checks every five minutes and runs once a day at `reminders.run_time` (bank time zone, `BANK_TIME_ZONE`, default Asia/Dhaka). Each reminder rule (setup list) has an event, lead times such as 30, 15 and 7 days, recipients (`rm`, `branch_manager`, a user group, or an email address) and an on/off switch; `document_expiry` rules can name document titles, so the bank can add rules such as fitness certificate or ground rent without code. Each reminder is sent once and logged. Without `SMTP_HOST` the emails are only logged. Administration > Reminders previews, runs and lists them.
- **Dashboard**: work waiting for checkers and the DM, records not verified, and the expiry and due lists (insurance, trade license, CIB, ratings, deferrals, other documents, covenants, sanctions, revaluation, vault returns), overdue first, for the next 7, 30 or 90 days. Everything respects the user's branches.
- **Reports**: Customer Documentation Status, Pending Document, Deferral, Document Inadequacy, Total Expiry, Insurance, SSC, Security Value, Safe-in and Safe-out, User Log, each with filters and Excel and PDF export.
- Rights: `vault.view`, `vault.request`, `vault.maker`, `vault.checker`, `reports.view`, `reminders.view`, `reminders.run`.

## What is in milestone 6

- **Demo data** for Test/UAT: `npm run demo -w apps/api` (or `node dist/db/cli.js demo --allow-production` in Docker) adds 3 branches, one user per role (password `Demo#2026`), 10 customers, 8 sanctions, 7 checklists, 3 SSCs and 3 vault files, entered through the API so every rule applies, with dates relative to today. Runs once per database; refuses `NODE_ENV=production` without `--allow-production`. Users, scenarios and a UAT test script: [docs/uat.md](docs/uat.md).
- **Core banking over HTTP**: `CBS_ADAPTER=http` calls the bank's REST API with bearer, basic or API-key authentication, timeout and the bank's CA, and reads the answer through a JSON field-mapping file, so SBAC's API (or another bank's) needs settings, not code: [docs/cbs-integration.md](docs/cbs-integration.md).
- **Data migration from Excel**: `cli import-template` writes the workbook; `cli import <file> --maker <user> --checker <user>` checks every row and lists problems by sheet and row without writing; `--commit` loads customers, people, sanctions, facilities, securities and checklist lines through maker and checker. Re-runnable: customers already in eDoc are skipped. [docs/data-migration.md](docs/data-migration.md).
- **System check** (Administration > System check, right `system.check`): go-live readiness of the database, document storage, secrets, email, AD, core banking, the reminder worker, the first admin's password and demo data, with a test email, a test AD sign-in and a test CBS lookup, each audited.
- **Go-live plan**: [docs/go-live.md](docs/go-live.md) has the two UAT rounds, the sign-off sheet and the cutover checklist; the role-by-role [training guide](https://claude.ai/artifact/6MduKx5MLCrEEx4RXzDcvg) has the session plan and exercises on the demo data.
- **Production and DR**: `deploy/backup.sh` (and `backup.ps1` for Windows) dumps the database and the documents volume with checksums, keeps 30 days and can copy to the DR site; `deploy/restore.sh` restores them (`restore.ps1` on Windows, with `-Project` to restore into a separate copy for a drill). [docs/install.md](docs/install.md) covers sizing, first install, HTTPS, upgrades, backups and switching to DR.

## Layout

```
apps/api     NestJS API (TypeScript), Knex migrations, tests
apps/web     React + Vite + Ant Design web app
seeds/banks  One JSON file per bank: settings, branches, groups, setup lists
docs/        Install, DR, CBS, data migration and UAT guides
deploy/      Backup and restore scripts
config/cbs/  Core banking field mappings
```

## Run it locally

Needs Node 22.12+ and PostgreSQL 16.

```bash
npm install
createdb edoc
npm run migrate          # creates the tables
npm run seed             # loads seeds/banks/sbac.json and the first admin user
npm run dev:api          # http://localhost:3000/api
npm run dev:web          # http://localhost:5173
```

Sign in as `admin` / `ChangeMe#123` (or `ADMIN_PASSWORD`); you must choose a new password first.
Without `SMTP_HOST`, emails are logged and stored in the `notification` table instead of being sent.

Tests run against a separate database that they wipe each time:

```bash
createdb edoc_test
npm test                 # or TEST_DATABASE_URL=postgres://... npm test
```

## Install on a server

```bash
cp .env.example .env     # fill in passwords, JWT_SECRET, APP_URL, SMTP and LDAP
docker compose up -d --build
```

The web app listens on `WEB_PORT` (8080). Migrations run on every API start; the bank seed runs when
`RUN_SEED=true` and never overwrites existing rows. Use the same images for Test/UAT, Production and DR.
The full guide, with backups and DR, is [docs/install.md](docs/install.md).

## Another bank

See [docs/new-bank.md](docs/new-bank.md). In short: copy `seeds/banks/sbac.json`, change the values,
set `BANK_SEED`, and point `LDAP_*` and `SMTP_*` at that bank's servers.

## Open questions carried from the plan

- Who is "DM" in the edit-request flow? A placeholder group `DM` exists until SBAC confirms.
- SBAC's CBS customer enquiry API (address, authentication, sample answers): with it, the HTTP adapter needs only a mapping file. See docs/cbs-integration.md.
- Which fields each security type needs; columns of the 10 core reports; where scanned files are stored.
