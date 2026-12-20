# Connecting eDoc to core banking (CBS)

eDoc asks core banking for one thing: a customer's details by CBS customer ID, when a maker types the ID
on the customer screen. The answer fills the customer form (name, type, address, TIN, trade licence,
directors and so on); the maker reviews it and saves.

## Adapters

`CBS_ADAPTER` picks how eDoc talks to core banking:

| Value | Use |
|---|---|
| `mock` | Made-up customers (CBS IDs 1001000001 to 1001000003). Development and demos. |
| `http` | The bank's REST API, configured by settings and a field-mapping file. No code per bank. |

A bank whose CBS has no REST API (only a database view, SOAP or files) needs a small gateway in front of
it, or a new adapter class next to `apps/api/src/cbs/http.adapter.ts`.

## Settings for `http`

| Variable | Meaning | Example |
|---|---|---|
| `CBS_BASE_URL` | Base address of the API | `https://cbs-gw.bank.local/api/v1/` |
| `CBS_CUSTOMER_PATH` | Path of the customer lookup; `{cbsId}` is replaced | `customers/{cbsId}` |
| `CBS_AUTH` | `none`, `bearer`, `basic` or `header` | `bearer` |
| `CBS_TOKEN` | Token for `bearer` or `header` | |
| `CBS_USERNAME`, `CBS_PASSWORD` | For `basic` | |
| `CBS_AUTH_HEADER` | Header name for `header` | `x-api-key` |
| `CBS_TIMEOUT_MS` | Give up after this long | `8000` |
| `CBS_TLS_REJECT_UNAUTHORIZED` | Keep `true`; use `CBS_CA_FILE` for the bank's own CA | `true` |
| `CBS_CA_FILE` | The bank's CA certificate (PEM), inside the container | `/app/config/cbs/bank-ca.pem` |
| `CBS_MAPPING_FILE` | Field mapping, inside the container | `/app/config/cbs/sbac.json` |

The `config/` folder of the repository is copied into the image at `/app/config`; a bank can also mount
its own folder there.

## The mapping file

It says where each eDoc field is in the bank's JSON answer. Start from
[config/cbs/example-mapping.json](../config/cbs/example-mapping.json).

- `root`: path to the customer object, e.g. `data` or `result.customer`. If it is a list, the first entry is used.
- `notFound`: which HTTP statuses mean "no such customer" (default 404), and/or a field and value that mean it.
- `fields`: for each eDoc field, either a dot path (`"tradeLicense.number"`) or a rule:
  - `{ "path": "custType", "map": { "I": "individual", "C": "company" }, "default": "other" }` translates codes;
  - `{ "path": "incDate", "date": "DD/MM/YYYY" }` reads dates (also `MM/DD/YYYY`; ISO dates work without it);
  - `{ "value": "HO" }` sets a fixed value.
  Fields not listed are read from the same name.
- `people`: the list of proprietors, directors or partners (`path`) and the same kind of `fields` for each person.

eDoc fields: `cbs_id`, `name`, `customer_type` (individual, proprietorship, partnership, company, other),
`branch_code`, `address`, `phone`, `email`, `tin`, `bin_vat`, `trade_license_no`, `trade_license_expiry`,
`registration_no`, `incorporation_date`, `business_nature`; for people `role` (proprietor, owner,
director, partner, signatory), `name`, `nid`, `date_of_birth`, `father_name`, `mother_name`,
`designation`, `share_percent`, `address`, `phone`.

## What to ask SBAC's CBS team

1. The customer enquiry API: address, method, authentication, and a sample answer for an individual, a proprietorship and a company.
2. Test and production addresses, and a test customer ID that exists in each.
3. The CA certificate if the API uses the bank's own certificate authority.
4. Firewall opening from the eDoc servers (Test/UAT, Production, DR) to the API.

With that, the setup is a mapping file and `.env` values. Test it from Customers > New > CBS lookup.
If a lookup fails, the API log (`docker compose -p edoc logs api`) shows the status without customer data.
