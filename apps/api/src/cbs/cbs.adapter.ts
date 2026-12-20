/**
 * Core banking (CBS) behind one interface, so each bank plugs in its own system.
 * SBAC's real adapter is written once SBAC shares its API spec; until then the mock serves development and UAT demos.
 */
export interface CbsPerson {
  role: 'proprietor' | 'owner' | 'director' | 'partner' | 'signatory';
  name: string;
  nid?: string;
  date_of_birth?: string;
  father_name?: string;
  mother_name?: string;
  designation?: string;
  share_percent?: number;
  address?: string;
  phone?: string;
}

export interface CbsCustomer {
  cbs_id: string;
  name: string;
  customer_type: 'individual' | 'proprietorship' | 'partnership' | 'company' | 'other';
  branch_code?: string;
  address?: string;
  phone?: string;
  email?: string;
  tin?: string;
  bin_vat?: string;
  trade_license_no?: string;
  trade_license_expiry?: string;
  registration_no?: string;
  incorporation_date?: string;
  business_nature?: string;
  people?: CbsPerson[];
}

export interface CbsAdapter {
  readonly name: string;
  findCustomer(cbsId: string): Promise<CbsCustomer | null>;
}

export const CBS_ADAPTER = Symbol('CBS_ADAPTER');
