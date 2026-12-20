# eDoc

Credit administration document management: track every borrower's sanctions, securities and
documents from approval to SSC and vault, with maker/checker on every change.
Built in-house for SBAC Bank PLC and kept configurable so another bank can run it without code changes.

Built so far, following the [first-version plan](https://claude.ai/artifact/DiRQJ96uHvY11TSNZ8MESY):
**milestone 1 (Foundation)**: sign-in, users, groups and rights, audit log, setup lists, migrations and Docker;
**milestone 2 (Customers)**: the customer record with all its tabs, core banking lookup and maker/checker.
Credit, documentation and SSC, vault, reminders and reports follow in milestones 3 to 5.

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

## Layout

```
apps/api     NestJS API (TypeScript), Knex migrations, tests
apps/web     React + Vite + Ant Design web app
seeds/banks  One JSON file per bank: settings, branches, groups, setup lists
docs/        Notes for installers and developers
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

## Another bank

See [docs/new-bank.md](docs/new-bank.md). In short: copy `seeds/banks/sbac.json`, change the values,
set `BANK_SEED`, and point `LDAP_*` and `SMTP_*` at that bank's servers.

## Open questions carried from the plan

- Who is "DM" in the edit-request flow? A placeholder group `DM` exists until SBAC confirms.
- CBS API spec for the customer lookup (milestone 2 uses a mock adapter until then).
- Which fields each security type needs; columns of the 10 core reports; where scanned files are stored.
