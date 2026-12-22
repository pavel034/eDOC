import { readFileSync } from 'fs';
import * as http from 'http';
import * as https from 'https';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { CbsAdapter, CbsCustomer, CbsPerson } from './cbs.adapter';

/**
 * A generic REST adapter for core banking: one GET per lookup, and a JSON mapping file that says where each eDoc field
 * sits in the bank's response. A new bank (or SBAC, once it shares its API) needs settings and a mapping file, not code.
 *
 * Mapping file, all keys optional:
 * {
 *   "root": "data.customer",                 // where the customer object sits in the response
 *   "notFound": { "status": [404], "path": "status", "equals": "NOT_FOUND" },
 *   "fields": {                              // eDoc field -> rule
 *     "name": "custName",                    //   a dot path into the customer object
 *     "customer_type": { "path": "type", "map": { "I": "individual", "C": "company" }, "default": "other" },
 *     "incorporation_date": { "path": "incDate", "date": "DD/MM/YYYY" },
 *     "branch_code": { "value": "HO" }       //   a fixed value
 *   },
 *   "people": { "path": "directors", "fields": { "role": { "value": "director" }, "name": "fullName", "nid": "nid" } }
 * }
 * Fields not listed are read from the same name in the response.
 */
export type FieldRule = string | { path?: string; value?: unknown; map?: Record<string, unknown>; default?: unknown; date?: 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'DD-MM-YYYY' | 'MM/DD/YYYY' };

export interface CbsMapping {
  root?: string;
  notFound?: { status?: number[]; path?: string; equals?: unknown };
  fields?: Record<string, FieldRule>;
  people?: { path: string; fields?: Record<string, FieldRule> };
}

export interface HttpCbsOptions {
  baseUrl: string;
  customerPath: string;
  auth: 'none' | 'bearer' | 'basic' | 'header';
  token?: string;
  username?: string;
  password?: string;
  authHeader?: string;
  timeoutMs: number;
  rejectUnauthorized: boolean;
  caFile?: string;
  mapping: CbsMapping;
}

const CUSTOMER_FIELDS = [
  'cbs_id', 'name', 'customer_type', 'branch_code', 'address', 'phone', 'email', 'tin', 'bin_vat', 'trade_license_no', 'trade_license_expiry',
  'registration_no', 'incorporation_date', 'business_nature',
] as const;
const PERSON_FIELDS = ['role', 'name', 'nid', 'date_of_birth', 'father_name', 'mother_name', 'designation', 'share_percent', 'address', 'phone'] as const;
const DATE_FIELDS = new Set(['trade_license_expiry', 'incorporation_date', 'date_of_birth']);
const CUSTOMER_TYPES = ['individual', 'proprietorship', 'partnership', 'company', 'other'];
const PERSON_ROLES = ['proprietor', 'owner', 'director', 'partner', 'signatory'];

export function getPath(obj: unknown, path: string | undefined): unknown {
  if (!path) return obj;
  return path.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
}

/** Turns the bank's date into YYYY-MM-DD, or undefined when it cannot be read. */
export function normaliseDate(v: unknown, format?: string): string | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  const s = String(v).trim();
  const m = s.match(/^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})/);
  if (!m) return undefined;
  let [y, mo, d] = [m[1], m[2], m[3]];
  if (format === 'DD/MM/YYYY' || format === 'DD-MM-YYYY' || (!format && m[3].length === 4)) [d, mo, y] = [m[1], m[2], m[3]];
  if (format === 'MM/DD/YYYY') [mo, d, y] = [m[1], m[2], m[3]];
  if (y.length !== 4) return undefined;
  const out = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return Number.isNaN(Date.parse(`${out}T00:00:00Z`)) ? undefined : out;
}

function apply(source: unknown, field: string, rule: FieldRule | undefined): unknown {
  let v: unknown;
  if (rule === undefined) v = getPath(source, field);
  else if (typeof rule === 'string') v = getPath(source, rule);
  else if ('value' in rule) v = rule.value;
  else v = getPath(source, rule.path ?? field);
  if (rule && typeof rule === 'object' && rule.map) v = v !== undefined && v !== null && String(v) in rule.map ? rule.map[String(v)] : undefined;
  if ((v === undefined || v === null || v === '') && rule && typeof rule === 'object' && 'default' in rule) v = rule.default;
  if (DATE_FIELDS.has(field)) return normaliseDate(v, typeof rule === 'object' ? rule.date : undefined);
  if (v === null || v === '') return undefined;
  return v;
}

/** Maps one response body to a CbsCustomer, or null when the mapping says the customer was not found. */
export function mapCustomer(body: unknown, mapping: CbsMapping, cbsId: string): CbsCustomer | null {
  if (mapping.notFound?.path && getPath(body, mapping.notFound.path) === mapping.notFound.equals) return null;
  const src = getPath(body, mapping.root);
  if (src === null || src === undefined || (Array.isArray(src) && src.length === 0)) return null;
  const one = Array.isArray(src) ? src[0] : src;
  const out: Record<string, unknown> = {};
  for (const f of CUSTOMER_FIELDS) {
    const v = apply(one, f, mapping.fields?.[f]);
    if (v !== undefined) out[f] = typeof v === 'number' ? String(v) : v;
  }
  out.cbs_id = String(out.cbs_id ?? cbsId);
  if (!out.name) throw new ServiceUnavailableException('The core banking response has no customer name; check the CBS field mapping');
  out.name = String(out.name).trim();
  if (!CUSTOMER_TYPES.includes(String(out.customer_type))) out.customer_type = 'other';

  const peopleSrc = getPath(one, mapping.people?.path ?? 'people');
  if (Array.isArray(peopleSrc)) {
    out.people = peopleSrc.map((p) => {
      const person: Record<string, unknown> = {};
      for (const f of PERSON_FIELDS) {
        const v = apply(p, f, mapping.people?.fields?.[f]);
        if (v !== undefined) person[f] = f === 'share_percent' ? Number(v) : String(v);
      }
      if (!PERSON_ROLES.includes(String(person.role))) person.role = 'signatory';
      return person as unknown as CbsPerson;
    }).filter((p) => p.name);
  }
  return out as unknown as CbsCustomer;
}

export class HttpCbsAdapter implements CbsAdapter {
  readonly name = 'http';
  private readonly logger = new Logger('CBS');
  private readonly ca?: Buffer;

  constructor(private readonly opts: HttpCbsOptions) {
    if (!opts.baseUrl) throw new Error('CBS_BASE_URL is required when CBS_ADAPTER=http');
    if (opts.caFile) this.ca = readFileSync(opts.caFile);
  }

  async findCustomer(cbsId: string): Promise<CbsCustomer | null> {
    const id = cbsId.trim();
    if (!/^[A-Za-z0-9-]{1,50}$/.test(id)) return null;
    const url = new URL(this.opts.customerPath.replace('{cbsId}', encodeURIComponent(id)), this.opts.baseUrl.endsWith('/') ? this.opts.baseUrl : `${this.opts.baseUrl}/`);
    const { status, body } = await this.get(url);
    if ((this.opts.mapping.notFound?.status ?? [404]).includes(status)) return null;
    if (status < 200 || status >= 300) {
      this.logger.warn(`Lookup ${id} answered ${status}`);
      throw new ServiceUnavailableException(`Core banking answered ${status}`);
    }
    let json: unknown;
    try { json = JSON.parse(body); } catch { throw new ServiceUnavailableException('Core banking did not answer with JSON'); }
    return mapCustomer(json, this.opts.mapping, id);
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { accept: 'application/json' };
    if (this.opts.auth === 'bearer') h.authorization = `Bearer ${this.opts.token ?? ''}`;
    if (this.opts.auth === 'basic') h.authorization = `Basic ${Buffer.from(`${this.opts.username ?? ''}:${this.opts.password ?? ''}`).toString('base64')}`;
    if (this.opts.auth === 'header') h[(this.opts.authHeader || 'x-api-key').toLowerCase()] = this.opts.token ?? '';
    return h;
  }

  private get(url: URL): Promise<{ status: number; body: string }> {
    const lib = url.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
      const req = lib.request(url, {
        method: 'GET', headers: this.headers(), timeout: this.opts.timeoutMs,
        ...(url.protocol === 'https:' ? { rejectUnauthorized: this.opts.rejectUnauthorized, ca: this.ca } : {}),
      }, (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => { size += c.length; if (size > 5_000_000) req.destroy(new Error('response too large')); else chunks.push(c); });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', (e) => {
        this.logger.warn(`Lookup failed: ${e.message}`);
        reject(new ServiceUnavailableException(e.message === 'timeout' ? 'Core banking did not answer in time' : 'Core banking cannot be reached'));
      });
      req.end();
    });
  }
}

export function loadMapping(file: string): CbsMapping {
  if (!file) return {};
  return JSON.parse(readFileSync(file, 'utf8')) as CbsMapping;
}
