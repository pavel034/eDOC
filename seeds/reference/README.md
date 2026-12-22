# Reference data from the bank's guidelines

These files are a faithful copy of the code lists and document lists in two source documents, kept as data so eDoc's setup lists can be loaded from them. They are not loaded automatically. A bank seed or an import step decides which rows to use.

Sources (kept outside the repository, in `F:\CAD Centralization`):

- **CRM policy**: `crm_2016.pdf`, the bank's Credit Risk Management policy guidelines (47 pages).
- **SBS 6th edition**: `sbs123_10dec26.pdf`, Bangladesh Bank, *Guidelines to fill in the Banking Statistics Returns (SBS-1, 2 & 3)*, Sixth edition (170 pages).

Page numbers below are the numbers printed on the page. The PDF page number is in brackets.

| File | Rows | Source | Pages |
|---|---|---|---|
| `crm-annexure-1-documents.csv` | 187 | CRM policy, Annexure-1: general documents (22), specific charge documents by type of borrower (28), by type of loan or credit facility (82) and by type of security (50), and bank-to-bank loan takeover documents (5) | 40–45 (40–45) |
| `sbs-sector-code.csv` | 773 | SBS Part 2, Chapter 2, Code List-1, Sector Code | 75–105 (85–115) |
| `sbs-economic-purpose-code.csv` | 148 | SBS Part 2, Chapter 4, Code List-3, Economic Purpose Code | 113–117 (123–127) |
| `sbs-security-code.csv` | 20 | SBS Part 2, Chapter 5, Code List-4, Security Code (COLLATERAL_ID) | 118 (128) |
| `sbs-loan-classification-code.csv` | 7 | SBS Part 2, Chapter 6, Code List-5, Loan Classification Code (LOAN_CLASS_ID) | 119 (129) |
| `sbs-bills-code.csv` | 25 | SBS Part 2, Chapter 7, Code List-6, Bills Code | 120 (130) |
| `sbs-industrial-scale-id.csv` | 15 | SBS Part 2, Chapter 8, Code List-7, Industrial Scale ID (CMSME and non-CMSME) | 121–122 (131–132) |
| `sbs-product-code.csv` | 4 | SBS Part 2, Chapter 9, Code List-8, Product Code | 127 (137) |
| `sbs-id-type.csv` | 6 | SBS Part 2, Chapter 1, column 5, ID Type | 67 (77) |
| `sbs-gender-code.csv` | 6 | SBS Part 2, Chapter 1, column 9, GENDER_CODE | 68 (78) |
| `sbs-nature-of-loan.csv` | 9 | SBS Part 2, Chapter 1, Nature of Loan | 68 (78) |
| `sbs-financing-indicator.csv` | 7 | SBS Part 2, Chapter 1, column 14, FINANCING_INDICATOR | 70 (80) |

## Columns

- Code lists have the columns `code,name,parent_code,notes`.
  - The SBS lists are grouped under headings that have no code of their own, for example "B. Industry > 1 Term Loan". `notes` holds that heading path.
  - `parent_code` is filled only where a heading has a code of its own. In these lists that happens only in the sector list.
  - Where the source also gives the code used in the 5th edition, `notes` says so, for example `5th edition code: 10`.
- `crm-annexure-1-documents.csv` has the columns `section,item_no,document_name,applies_to,mandatory,notes`.
  - `item_no` is the serial number in the source's table followed by the bullet position, for example `8.3` is the third document for "8. Home Loan for purchase of Flat or Floor Space".
  - `mandatory` is empty: the Annexure gives no mandatory or optional marks.

## How it was extracted, and limits

- The large lists (sector, economic purpose, bills) were read from the PDF's text positions, pairing each code with the line beside it. Names that wrap over two or three lines were joined.
- I compared the count of codes in each list with the codes printed in the code column of those pages, and they matched: sector 773 and economic purpose 148.
- I checked pages 75 and 101 of the sector list by eye against the rendered page.
- The small tables (security, loan classification, industrial scale, product, ID type, gender, nature of loan, financing indicator) and Annexure-1 were copied by hand from the rendered pages.
- Spelling is kept as in the source, including obvious typos ("form the owner", "favoringg", "bank bank", "mortgagse").
- The CRM PDF contains editorial remarks such as "[spell out acronym]". They are kept, and the row's `notes` says so.
- **Industrial Scale ID:** the source is a table with merged cells. Each row is one code: type and subsector in `name`, and the fixed asset, personnel and turnover limits in `notes`. The "Large" code 10011 covers three subsectors, and all three are described in its `notes`.
- **Not extracted:**
  - Code List-2, Type of Deposit Code (Chapter 3). It is for deposit accounts, not loans.
  - The SBS Appendix (PDF pages 149–170). It lists the subsidiary organisations under the corporations named in the sector list, and has no codes.

## How eDoc uses these files

- `build_sbac_lists.py` turns `crm-annexure-1-documents.csv` into SBAC's document titles (codes `ANX_…`, or the existing title where the document is the same, e.g. Demand Promissory Note = `DP_NOTE`), checklist templates `ANX_GENERAL`, `ANX_BORROWER_*`, `ANX_FACILITY_nn`, `ANX_SECURITY_nn`, `ANX_TAKEOVER`, the extra facility and security types the Annexure names, and the SBS code types, and writes them into `seeds/banks/sbac.json`. Run it again after a CSV changes.
- The SBS code lists are loaded straight from these CSVs by the seed (`codeFiles` in `sbac.json`), with the heading path as the code's group.
- Templates other than `ANX_TAKEOVER` add themselves to a new checklist: general documents always, borrower documents by customer type, facility documents for the facilities of that type, security documents for the facilities the security covers. Switch this off with the setting `checklist.auto_templates`.
- Every Annexure document is marked mandatory, because the Annexure gives no marks; change any line in Setup > Checklist templates.
- Existing installations get the new rows on their next start; rows that exist are never overwritten.
