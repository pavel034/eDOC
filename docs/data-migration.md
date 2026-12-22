# Moving existing data into eDoc

Customers, sanctions (with facilities and securities) and checklist lines come in from one Excel workbook.

## 1. Get the template

```bash
node dist/db/cli.js import-template edoc-import.xlsx                         # on a server, inside the api container:
docker compose -p edoc exec api node dist/db/cli.js import-template /tmp/edoc-import.xlsx
docker compose -p edoc cp api:/tmp/edoc-import.xlsx .
```

A copy is also in [docs/edoc-import-template.xlsx](edoc-import-template.xlsx).

Sheets (row 1 holds the column names; required columns are marked):

| Sheet | One row per | Links by |
|---|---|---|
| Customers | customer | `ref` (any unique text) |
| People | proprietor, director, partner | `customer_ref` |
| Sanctions | sanction letter | `ref`, `customer_ref` |
| Facilities | limit (inner limits use `parent_key`) | `sanction_ref` = the sanction's `ref` |
| Securities | security; `facility_keys` lists the facilities it covers, e.g. `f1,f2` | `sanction_ref` |
| Documents | checklist line | `sanction_ref` |

Codes (branch, facility type, security type, checklist template, document title) are the codes in eDoc's Setup screens.
Dates are YYYY-MM-DD, DD/MM/YYYY, or real Excel dates.

A sanction with `activation_date` and a `cbs_account_no` on every main facility is loaded as active
(the customer then needs its `cbs_id`). Document lines are matched to the sanction's checklist template by
document title; titles outside the template are added as extra lines.

## 2. Check the file (writes nothing)

```bash
docker compose -p edoc cp edoc-import.xlsx api:/tmp/edoc-import.xlsx
docker compose -p edoc exec api node dist/db/cli.js import /tmp/edoc-import.xlsx --maker <maker user> --checker <checker user>
```

It lists every problem with its sheet and row, e.g. `Facilities row 14: unknown facility type CCH`.
Fix the file and run again until it says "No problems found".

## 3. Load it

Add `--commit`. Each customer, its sanctions and checklist are entered by the maker user and verified by
the checker user through the normal API, so the audit log shows who loaded what, and every rule
(limits, banking mode, branch access) applies. Use two named migration users that belong to the
CAD maker and CAD checker groups; lock them after go-live.

- A customer whose `cbs_id` is already in eDoc is skipped, so the same file can be run again after fixing failures.
- If one customer fails, the others still load. The output says which failed and why; anything shown above
  the failure for that customer was saved, so finish it in the app.
- Scanned files are not part of the workbook; attach them to the checklist lines in the app.

Rehearse on Test/UAT with the full file, then compare counts and a sample of customers with the old system
before loading Production.
