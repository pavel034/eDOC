import type { CbsAdapter, CbsCustomer } from './cbs.adapter';

/** Made-up customers for development and demos. Not real people or businesses. */
const CUSTOMERS: CbsCustomer[] = [
  {
    cbs_id: '1001000001',
    name: 'Rupali Agro Processing Ltd.',
    customer_type: 'company',
    branch_code: 'HO',
    address: 'House 12, Road 5, Dhanmondi, Dhaka',
    phone: '01700000001',
    email: 'accounts@rupali-agro.example',
    tin: '123456789012',
    bin_vat: '000111222-0101',
    trade_license_no: 'TRAD/DNCC/012345/2024',
    trade_license_expiry: '2027-06-30',
    registration_no: 'C-123456/2015',
    incorporation_date: '2015-03-15',
    business_nature: 'Rice and flour milling',
    people: [
      { role: 'director', name: 'Abdul Karim', nid: '1990123456789', designation: 'Managing Director', share_percent: 60, phone: '01700000011' },
      { role: 'director', name: 'Nasrin Akter', nid: '1992987654321', designation: 'Director', share_percent: 40, phone: '01700000012' },
    ],
  },
  {
    cbs_id: '1001000002',
    name: 'Mitali Traders',
    customer_type: 'proprietorship',
    branch_code: 'HO',
    address: '45 Station Road, Narayanganj',
    phone: '01700000002',
    tin: '987654321098',
    trade_license_no: 'NCC/2025/5566',
    trade_license_expiry: '2026-12-31',
    business_nature: 'Wholesale of consumer goods',
    people: [{ role: 'proprietor', name: 'Mohammad Hasan', nid: '1985111222333', date_of_birth: '1985-02-10', father_name: 'Abdur Rahman', phone: '01700000021' }],
  },
  {
    cbs_id: '1001000003',
    name: 'Farzana Rahman',
    customer_type: 'individual',
    branch_code: 'HO',
    address: 'Flat 4B, 7 Green Road, Dhaka',
    phone: '01700000003',
    tin: '555666777888',
    people: [{ role: 'owner', name: 'Farzana Rahman', nid: '1988444555666', date_of_birth: '1988-09-01' }],
  },
];

export class MockCbsAdapter implements CbsAdapter {
  readonly name = 'mock';
  async findCustomer(cbsId: string): Promise<CbsCustomer | null> {
    return structuredClone(CUSTOMERS.find((c) => c.cbs_id === cbsId.trim()) ?? null);
  }
}
