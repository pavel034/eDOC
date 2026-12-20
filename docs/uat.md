# UAT: demo data and test script

## Demo data

On a Test/UAT installation (never Production):

```bash
docker compose -p edoc exec api node dist/db/cli.js demo --allow-production     # Docker
npm run demo -w apps/api                                                          # development
```

It runs once per database and enters everything through the API, as the users below, with dates relative to
today so the dashboard and reminders always have items due. All names, IDs and accounts are made up.

Users (password `Demo#2026` for all):

| User | Group | Branch |
|---|---|---|
| demo.rm.ho, demo.bm.ho | Branch RM, Branch Manager | Head Office (also covers Sylhet) |
| demo.rm.gul, demo.bm.gul | Branch RM, Branch Manager | Gulshan |
| demo.rm.ctg, demo.bm.ctg | Branch RM, Branch Manager | Agrabad, Chattogram |
| demo.cad.maker, demo.cad.checker | CAD maker, CAD checker | all branches |
| demo.approver | DM (approves edit requests) | all branches |
| demo.auditor | Auditor (read only) | all branches |

Customers and where each one stops:

| Customer | Branch | What to test |
|---|---|---|
| Meghna Rice Mills Ltd. | HO | Active CC + term loan, all documents obtained, clean SSC, file in the vault |
| Karnaphuli Steel Works Ltd. | CTG | Mortgage; DP note deferred, conditional SSC, vault file temporarily out (due back in 3 days) |
| Surma Tea Traders | SYL | Continuity letter inadequate |
| Al-Noor Fabrics | GUL | Islamic (Murabaha, MTR), clean SSC, vault requisition waiting for CAD |
| Bismillah Poultry Farm | HO | Islamic HPSM, checklist verified with most lines still pending |
| Padma Pharmaceuticals Ltd. | GUL | Active; checklist started but not submitted |
| Nadia Islam | HO | Individual; SOD sanction waiting for the branch manager |
| Jamuna Electronics | CTG | Customer waiting for the branch manager |
| Green Valley Agro | SYL | Customer still a draft |
| Rupsha Shipbuilders Ltd. | CTG | Sanction expiring in 9 days; DP note deferral due soon; CIB class SS |

## Test script

Each step names the user. Expected results in brackets.

1. **Sign-in and access**: demo.rm.gul sees only Al-Noor Fabrics and Padma Pharmaceuticals [other branches hidden]. Three wrong passwords lock an account [locked; admin unlocks].
2. **Customer**: demo.bm.ctg verifies Jamuna Electronics [verified]. demo.rm.ho opens Green Valley Agro, adds a director, submits; demo.bm.ho verifies it.
3. **Maker/checker**: the maker of a record cannot verify it [refused].
4. **Sanction**: demo.bm.ho verifies Nadia Islam's sanction; demo.rm.ho requests activation with the CBS account; demo.bm.ho verifies [active].
5. **Checklist**: demo.rm.gul completes Padma Pharmaceuticals' checklist, attaches a PDF to a line, submits; demo.bm.gul verifies.
6. **Edit after verify**: demo.rm.ho asks to edit Meghna's checklist; demo.approver approves; demo.rm.ho edits and resubmits.
7. **SSC**: demo.cad.maker issues an SSC for Surma Tea Traders [only conditional allowed while a line is inadequate]; demo.cad.checker verifies; download the PDF.
8. **Vault**: demo.cad.maker fulfils Al-Noor's requisition with a temporary out; demo.cad.checker verifies; demo.cad.maker records Karnaphuli's return.
9. **Dashboard**: demo.cad.checker sees insurance, trade licence, CIB, deferral, covenant, sanction, revaluation and vault-return items in the 30-day view.
10. **Reminders**: admin opens Administration > Reminders > Preview [items with lead times]; Run now [logged; emailed if SMTP is set].
11. **Reports**: run each of the 10 reports and export one to Excel and PDF. demo.auditor can open the User Log.
12. **CBS lookup**: with the mock adapter, new customer with CBS ID 1001000001 fills the form.
13. **Data migration**: load [the import template](edoc-import-template.xlsx) with the example rows (see data-migration.md).
14. **Backup and restore**: run `deploy/backup.sh`, change a record, run `deploy/restore.sh` [the change is gone].

Record each result (pass, fail, remark) and raise failures as issues with the user, record and steps.
