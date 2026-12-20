import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateMsg = { message: '$property must be a date (YYYY-MM-DD)' };
const KEY = /^[A-Za-z0-9_-]{1,40}$/;

export const CHARGE_TYPES = ['lien', 'hypothecation', 'registered_mortgage', 'equitable_mortgage', 'pledge', 'assignment', 'other'];
export const FREQUENCIES = ['one_time', 'monthly', 'quarterly', 'half_yearly', 'yearly'];

export class FacilityGuarantorDto {
  @IsIn(['personal', 'corporate']) kind: string;
  @IsString() @MaxLength(300) name: string;
  @IsOptional() @IsString() @MaxLength(30) nid?: string | null;
  @IsOptional() @IsNumber() @Min(0) guaranteed_amount?: number | null;
}

export class FacilityDto {
  /** Stable reference inside the sanction, chosen by the screen (e.g. "f1"). */
  @IsString() @Matches(KEY) key: string;
  /** Key of the main facility when this is an inner limit. */
  @IsOptional() @IsString() @Matches(KEY) parent_key?: string | null;
  @IsInt() facility_type_id: number;
  @IsNumber() @Min(0.01) limit_amount: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100) rate_percent?: number | null;
  @IsOptional() @IsNumber() @Min(0) @Max(100) margin_percent?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(600) tenor_months?: number | null;
  @IsOptional() @Matches(DATE, dateMsg) expiry_date?: string | null;
  @IsOptional() @IsBoolean() is_revolving?: boolean;
  @IsOptional() @IsString() @MaxLength(500) purpose?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => FacilityGuarantorDto) guarantors?: FacilityGuarantorDto[];
}

export class SecurityDto {
  @IsString() @Matches(KEY) key: string;
  @IsInt() security_type_id: number;
  @IsIn(CHARGE_TYPES) charge_type: string;
  @IsString() @MaxLength(1000) description: string;
  @IsOptional() @IsString() @MaxLength(300) owner_name?: string | null;
  @IsOptional() @IsNumber() @Min(0) market_value?: number | null;
  @IsOptional() @IsNumber() @Min(0) forced_sale_value?: number | null;
  @IsOptional() @Matches(DATE, dateMsg) valuation_date?: string | null;
  @IsOptional() @IsString() @MaxLength(200) valuer?: string | null;
  @IsOptional() @IsString() @MaxLength(500) location?: string | null;
  @IsOptional() @IsString() @MaxLength(100) deed_no?: string | null;
  /** Facilities this security backs, by facility key. */
  @IsArray() @IsString({ each: true }) facility_keys: string[];
}

export class CovenantDto {
  @IsString() @Matches(KEY) key: string;
  @IsInt() covenant_type_id: number;
  @IsOptional() @IsString() @Matches(KEY) facility_key?: string | null;
  @IsOptional() @IsString() description?: string | null;
  @IsIn(FREQUENCIES) frequency: string;
  @IsOptional() @Matches(DATE, dateMsg) first_due_date?: string | null;
}

/** A whole sanction as the maker enters it: approval, sanction letter and every facility, security and covenant. */
export class SanctionDto {
  @IsInt() customer_id: number;
  @IsOptional() @IsString() @MaxLength(100) approval_ref?: string | null;
  @IsOptional() @Matches(DATE, dateMsg) approval_date?: string | null;
  @IsOptional() @IsString() @MaxLength(100) approving_authority?: string | null;
  @IsIn(['new', 'renewal', 'enhancement', 'reduction']) proposal_type: string;
  @IsString() @MaxLength(100) sanction_ref: string;
  @Matches(DATE, dateMsg) sanction_date: string;
  @IsOptional() @Matches(DATE, dateMsg) expiry_date?: string | null;
  @IsOptional() @IsString() @Matches(/^[A-Z]{3}$/) currency?: string;
  @IsOptional() @IsInt() checklist_template_id?: number | null;
  @IsOptional() @IsString() remarks?: string | null;
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => FacilityDto) facilities: FacilityDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => SecurityDto) securities?: SecurityDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => CovenantDto) covenants?: CovenantDto[];
  @IsOptional() @IsInt() version?: number;
}

export class ActivateDto {
  @Matches(DATE, dateMsg) activation_date: string;
  /** CBS account number per facility key. */
  @IsObject() accounts: Record<string, string>;
  @IsOptional() @IsInt() version?: number;
}

export class CloseDto {
  @Matches(DATE, dateMsg) close_date: string;
  @IsString() @MaxLength(2000) reason: string;
  @IsOptional() @IsInt() version?: number;
}
