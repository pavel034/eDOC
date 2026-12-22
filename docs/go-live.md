# Go-live plan: UAT rounds, sign-off and cutover

## 1. UAT rounds

| Round | Where | Who | Data | Exit |
|---|---|---|---|---|
| UAT 1 | Test/UAT server | CAD makers and checkers, 2 branches, IT | Demo data (`cli demo`) | Every step of [uat.md](uat.md) run; failures logged |
| Fixes | | Development | | New release tag on Test/UAT |
| UAT 2 | Test/UAT server, fresh database | Same users plus DM, auditor | Rehearsal migration of the real Excel file | No open critical or high issues; sign-off below |

Log each issue with: user, screen, record number, steps, expected, actual, severity (critical, high, medium, low).
Critical = data wrong or lost, or work cannot continue. High = a rule is broken or a report is wrong, with a workaround.

## 2. Sign-off

| Area | Tested by | Result | Date | Signature |
|---|---|---|---|---|
| Sign-in, users, groups and rights | | | | |
| Customers and CBS lookup | | | | |
| Sanctions, limits, securities, covenants, activation | | | | |
| Documentation checklist, deferral, waiver, edit requests | | | | |
| SSC (clean and conditional) | | | | |
| Vault (safe-in, requisition, temporary out, return, release) | | | | |
| Dashboard and reminder emails | | | | |
| The 10 reports and exports | | | | |
| Data migration (counts and sample match the old records) | | | | |
| Backup and restore drill | | | | |
| Security review (IT security) | | | | |

Approved for go-live: Head of CAD ____________ Head of IT ____________ Date ________

## 3. Cutover checklist

**Two weeks before**
- [ ] Production and DR servers installed from the release tag ([install.md](install.md)); HTTPS name in DNS
- [ ] `.env` filled: secrets, SMTP, AD, CBS; System check (Administration > System check) shows no problem
- [ ] Test email received; AD test passes for a CAD user; CBS lookup finds a known customer
- [ ] Branches, user groups and rights reviewed by CAD; setup lists (document titles, checklist templates, reminder rules) agreed
- [ ] Users created (or AD sign-in on) and trained ([training guide](https://claude.ai/artifact/6MduKx5MLCrEEx4RXzDcvg))
- [ ] Nightly backup scheduled, copy to DR working, one restore drill done on DR

**Go-live weekend**
- [ ] Freeze the old register (no new entries after the agreed time)
- [ ] Final Excel export from the old records; run `cli import` check-only until clean
- [ ] Backup the empty Production database
- [ ] `cli import --commit` with the two migration users; keep the output
- [ ] Compare counts (customers, sanctions, checklist lines) and a sample of 20 customers with the old records
- [ ] Lock the migration users; confirm demo data is **not** loaded (System check shows "Demo data: None")
- [ ] Backup Production; open to users

**First week**
- [ ] Watch System check daily: reminder worker ran, emails sent
- [ ] Daily check-in with CAD for issues; hot fixes go through Test/UAT first
- [ ] Keep the old register read-only for 3 months
