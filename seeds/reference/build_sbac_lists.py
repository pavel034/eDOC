"""Builds SBAC's document titles, checklist templates, facility and security types and code types
from the reference CSVs in this folder, and writes them into ../banks/sbac.json.

Run again after the CSVs change:  python seeds/reference/build_sbac_lists.py
Existing installations pick up new rows on their next start (the seed never overwrites rows that exist).
"""
import csv
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
SEED = os.path.join(HERE, '..', 'banks', 'sbac.json')

# Annexure documents that are the same as a document title eDoc already had.
SAME_AS = {
    'demand promissory note': 'DP_NOTE',
    'letter of arrangement': 'LETTER_ARRANGEMENT',
    'up to date cib report': 'CIB_REPORT',
    'acceptance by the borrower of the sanction letter': 'SANCTION_ACCEPT',
    'trade license (up to date)': 'TRADE_LICENSE',
    'letter of continuity': 'LETTER_CONTINUITY',
    'insurance policy cover note': 'INSURANCE',
    'letter of hypothecation of stock in trade': 'LETTER_HYPOTHECATION',
    'letter of hypothecation': 'LETTER_HYPOTHECATION',
    'memorandum and articles of association (certified by rjsc)': 'MOA_AOA',
    'form xii certified by rjsc (particulars of directors)': 'FORM_XII',
    'board resolution in respect of availing loans and execution of document with bank': 'BOARD_RESOLUTION',
    'mortgage deed duly registered along with registration receipt duly discharged': 'MORTGAGE_DEED',
    'registered igpa favoring bank to sell the property': 'IGPA',
    "lawyer's opinion in respect of acceptability of the property as collateral security": 'LEGAL_OPINION',
}

BORROWER = {'1': ('individual', 'Individual borrower'), '2': ('proprietorship', 'Proprietorship firm'),
            '3': ('partnership', 'Partnership firm'), '4': ('company', 'Limited company')}

# Annexure facility number -> (template code, eDoc facility type codes it applies to)
FACILITY = {
    '1': ['CC_HYP'], '2': ['CC_PLEDGE'], '3': ['OD'], '4': ['SOD_WO'], '5': ['SOD'], '6': ['SOD_SCHEME'], '7': ['TL'],
    '8': ['HOME_LOAN'], '9': ['PERSONAL_LOAN'], '10': [], '11': ['LEASE'], '12': ['HIRE_PURCHASE', 'HPSM'], '13': ['HBL'],
    '14': ['HBL_DEV'], '15': ['IDBP'], '16': ['BG'], '17': ['SYNDICATED'], '18': ['LTR', 'MTR'],
}
NEW_FACILITY_TYPES = [
    {'code': 'CC_PLEDGE', 'name': 'Cash Credit (Pledge)', 'category': 'funded', 'banking_mode': 'conventional'},
    {'code': 'SOD_WO', 'name': 'Secured Overdraft (Work Order)', 'category': 'funded', 'banking_mode': 'conventional'},
    {'code': 'SOD_SCHEME', 'name': 'Secured Overdraft (Scheme Deposit)', 'category': 'funded', 'banking_mode': 'conventional'},
    {'code': 'HOME_LOAN', 'name': 'Home Loan (purchase of flat or floor space)', 'category': 'funded', 'banking_mode': 'conventional'},
    {'code': 'PERSONAL_LOAN', 'name': "Consumers' Loan / Personal Loan", 'category': 'funded', 'banking_mode': 'conventional'},
    {'code': 'SME_LOAN', 'name': 'SME / Small Loan', 'category': 'funded', 'banking_mode': 'conventional'},
    {'code': 'LEASE', 'name': 'Lease Finance', 'category': 'funded', 'banking_mode': 'conventional'},
    {'code': 'HIRE_PURCHASE', 'name': 'Hire Purchase Loan', 'category': 'funded', 'banking_mode': 'conventional'},
    {'code': 'HBL', 'name': 'House Building Loan', 'category': 'funded', 'banking_mode': 'conventional'},
    {'code': 'HBL_DEV', 'name': 'House Building Loan (to Developer)', 'category': 'funded', 'banking_mode': 'conventional'},
    {'code': 'IDBP', 'name': 'Inland Documentary Bill Purchase (IDBP)', 'category': 'funded', 'banking_mode': 'conventional'},
    {'code': 'SYNDICATED', 'name': 'Syndicated Loan', 'category': 'funded', 'banking_mode': 'both'},
]
SECURITY = {'1': ['CORP_GUARANTEE'], '2': ['GENERAL_CHARGE'], '3': ['PLEDGE_GOODS'], '4': ['ASSIGNMENT_BILL'], '5': ['CASH'],
            '6': ['SHARES'], '7': ['PARI_PASSU'], '8': ['LAND_BUILDING', 'FLAT']}
NEW_SECURITY_TYPES = [
    {'code': 'CORP_GUARANTEE', 'name': 'Corporate guarantee', 'category': 'other'},
    {'code': 'PLEDGE_GOODS', 'name': 'Pledge of goods in trade', 'category': 'charge'},
    {'code': 'ASSIGNMENT_BILL', 'name': 'Assignment of bills (work order)', 'category': 'charge'},
    {'code': 'SHARES', 'name': 'Lien on dematerialised stock / shares', 'category': 'other'},
]

CODE_TYPES = [
    ('SECTOR', 'Sector Code (SBS Code List-1)', 'customer', 'sbs-sector-code.csv'),
    ('SME', 'SME / Industrial Scale ID (SBS Code List-7)', 'customer', 'sbs-industrial-scale-id.csv'),
    ('ID_TYPE', 'ID Type (SBS)', 'customer', 'sbs-id-type.csv'),
    ('GENDER', 'Gender Code (SBS)', 'customer', 'sbs-gender-code.csv'),
    ('ECON_PURPOSE', 'Economic Purpose Code (SBS Code List-3)', 'facility', 'sbs-economic-purpose-code.csv'),
    ('PRODUCT', 'Product Code (SBS Code List-8)', 'facility', 'sbs-product-code.csv'),
    ('LOAN_CLASS', 'Loan Classification Code (SBS Code List-5)', 'facility', 'sbs-loan-classification-code.csv'),
    ('BILLS', 'Bills Code (SBS Code List-6)', 'facility', 'sbs-bills-code.csv'),
    ('NATURE_OF_LOAN', 'Nature of Loan (SBS)', 'facility', 'sbs-nature-of-loan.csv'),
    ('FINANCING_INDICATOR', 'Financing Indicator (SBS)', 'facility', 'sbs-financing-indicator.csv'),
    ('SECURITY_CODE', 'Security Code (SBS Code List-4)', 'security', 'sbs-security-code.csv'),
]

EXPIRY_WORDS = ('rent receipt', 'tax payment receipt')
PER_PERSON = ('of the directors', 'of directors', 'of the partners', 'of partners', 'of the guarantor', 'of guarantor')


def clean(name):
    return re.sub(r'\s*\[spell out acronym\]', '', name).strip()


def norm(name):
    return re.sub(r'\s+', ' ', clean(name)).strip().lower().rstrip('.')


def main():
    seed = json.load(open(SEED, encoding='utf-8'))
    lists = seed['lists']
    rows = list(csv.DictReader(open(os.path.join(HERE, 'crm-annexure-1-documents.csv'), encoding='utf-8')))

    titles = {t['code']: t for t in lists['document-titles']}
    by_name = {}
    templates = {}

    def section_key(r):
        s = r['section']
        num = r['applies_to'].split('.')[0].strip()
        if s.startswith('General'):
            return 'G', None
        if s.startswith('A.'):
            return 'A', num
        if s.startswith('B.'):
            return 'B', num
        if s.startswith('C.'):
            return 'C', num
        return 'T', None

    for r in rows:
        name = clean(r['document_name'])
        if name.lower().startswith('as per type of borrower'):
            continue  # SME loan: an instruction, not a document
        letter, num = section_key(r)
        part = {'G': 'General', 'T': 'Takeover'}.get(letter, letter)
        ref = f"CRM Annexure-1 {part} {r['item_no']}"
        key = norm(name)
        code = SAME_AS.get(key) or by_name.get(key)
        if not code:
            code = f"ANX_{letter}{r['item_no'].replace('.', '_')}"
            category = {'G': 'general', 'A': 'customer', 'B': 'charge', 'C': 'security', 'T': 'other'}[letter]
            if 'insurance' in key:
                category = 'insurance'
            if 'lawyer' in key or 'legal' in key:
                category = 'legal'
            titles[code] = {
                'code': code, 'name': name[:300], 'category': category,
                'has_expiry': any(w in key for w in EXPIRY_WORDS),
                'allows_sub_items': any(w in key for w in PER_PERSON),
                'source_ref': ref[:100],
            }
        elif code in titles and not titles[code].get('source_ref'):
            titles[code]['source_ref'] = ref[:100]
        by_name[key] = code

        if letter == 'G':
            tcode, tname, applies, codes = 'ANX_GENERAL', 'CRM Annexure-1: general documents', 'always', []
        elif letter == 'A':
            bt, label = BORROWER[num]
            tcode, tname, applies, codes = f'ANX_BORROWER_{bt.upper()}', f'CRM Annexure-1: {label}', 'customer_type', [bt]
        elif letter == 'B':
            label = re.sub(r'\s*\[spell out acronym\]', '', r['applies_to'].split('.', 1)[1]).strip()
            tcode, tname, applies, codes = f'ANX_FACILITY_{int(num):02d}', f'CRM Annexure-1: {label}', 'facility_type', FACILITY[num]
        elif letter == 'C':
            label = r['applies_to'].split('.', 1)[1].strip()
            tcode, tname, applies, codes = f'ANX_SECURITY_{int(num):02d}', f'CRM Annexure-1: {label}', 'security_type', SECURITY[num]
        else:
            tcode, tname, applies, codes = 'ANX_TAKEOVER', 'CRM Annexure-1: bank-to-bank loan takeover', 'manual', []
        t = templates.setdefault(tcode, {'code': tcode, 'name': tname[:200], 'description': 'From the CRM policy guidelines, Annexure-1. Added to a new checklist by itself when it applies.' if applies != 'manual' else 'From the CRM policy guidelines, Annexure-1. Pick it on the sanction for a takeover.',
                                          'applies_to': applies, 'applies_codes': codes, 'items': []})
        if not any(i['title_code'] == code for i in t['items']):
            t['items'].append({'title_code': code, 'mandatory': True})

    lists['document-titles'] = list(titles.values())
    existing = {t['code'] for t in lists['checklist-templates'] if not t['code'].startswith('ANX_')}
    lists['checklist-templates'] = [t for t in lists['checklist-templates'] if t['code'] in existing] + [t for t in templates.values() if t['items']]

    fac = [f for f in lists['facility-types'] if f['code'] not in {n['code'] for n in NEW_FACILITY_TYPES}]
    lists['facility-types'] = fac + NEW_FACILITY_TYPES
    sec = [s for s in lists['security-types'] if s['code'] not in {n['code'] for n in NEW_SECURITY_TYPES}]
    lists['security-types'] = sec + NEW_SECURITY_TYPES

    types = {t['code']: t for t in lists['code-types']}
    for code, name, applies, _ in CODE_TYPES:
        types[code] = {**types.get(code, {}), 'code': code, 'name': name, 'applies_to': applies}
    lists['code-types'] = list(types.values())
    seed['codeValues'] = {k: v for k, v in seed.get('codeValues', {}).items() if k not in {c[0] for c in CODE_TYPES}}
    seed['codeFiles'] = {code: f'../reference/{f}' for code, _, _, f in CODE_TYPES}

    with open(SEED, 'w', encoding='utf-8') as fh:
        json.dump(seed, fh, indent=2, ensure_ascii=False)
        fh.write('\n')
    print(f"titles {len(lists['document-titles'])}, templates {len(lists['checklist-templates'])}, facility types {len(lists['facility-types'])}, "
          f"security types {len(lists['security-types'])}, code types {len(lists['code-types'])}")


if __name__ == '__main__':
    main()
