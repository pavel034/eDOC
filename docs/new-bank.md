# Setting up eDoc for another bank

Nothing bank-specific lives in code. An installation belongs to a bank through three things:

1. **The seed file** `seeds/banks/<bank>.json`, loaded once on first start:
   - `settings`: bank name, short name, address, logo URL, currency, banking modes,
     terminology (for example "Investment" and "Profit" for Islamic banking), password and session rules.
   - `branches`: at least the head office (`is_head_office: true`). Import the full list later,
     or add branches in Setup > Branches.
   - `groups`: user groups with their rights. Rights accept wildcards such as `setup.*.view`.
     See `apps/api/src/common/permissions.ts` for the full list.
   - `lists`: starting values for any setup list (code types, rating types, security types,
     document titles, checklist templates, reminder rules, SSC templates).
   - `codeValues`: values for each code type, by code type code.
2. **Environment variables** (`.env`): database, `JWT_SECRET`, `APP_URL`, `LDAP_*`, `SMTP_*`, `BANK_SEED`.
3. **Settings and setup lists** changed later from the Administration and Setup screens,
   with maker/checker and audit.

Steps:

```bash
cp seeds/banks/sbac.json seeds/banks/newbank.json   # edit the values
# in .env
BANK_SEED=newbank
RUN_SEED=true
docker compose up -d --build
```

Seeded records arrive verified, so the bank can start at once. Everything changed after that goes
through maker/checker.

Integrations each sit behind an adapter. A bank whose core banking has a REST API needs only `CBS_*`
settings and a mapping file ([cbs-integration.md](cbs-integration.md)); any other core banking needs a new adapter, not new screens.
