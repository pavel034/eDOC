import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateMsg = { message: '$property must be a date (YYYY-MM-DD)' };

export const CUSTOMER_TYPES = ['individual', 'proprietorship', 'partnership', 'company', 'other'];
export const PERSON_ROLES = ['proprietor', 'owner', 'director', 'partner', 'signatory', 'nominee'];
export const CIB_CLASSES = ['NIL', 'STD', 'SMA', 'SS', 'DF', 'BL'];

export class PersonDto {
  @IsIn(PERSON_ROLES) role: string;
  @IsString() @MaxLength(300) name: string;
  @IsOptional() @IsString() @Matches(/^\d{10}$|^\d{13}$|^\d{17}$/, { message: 'NID must have 10, 13 or 17 digits' }) nid?: string | null;
  @IsOptional() @IsString() @MaxLength(30) passport_no?: string | null;
  @IsOptional() @Matches(DATE, dateMsg) date_of_birth?: string | null;
  @IsOptional() @IsString() @MaxLength(300) father_name?: string | null;
  @IsOptional() @IsString() @MaxLength(300) mother_name?: string | null;
  @IsOptional() @IsString() @MaxLength(100) designation?: string | null;
  @IsOptional() @IsNumber() @Min(0) @Max(100) share_percent?: number | null;
  @IsOptional() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @IsString() @MaxLength(50) phone?: string | null;
  @IsOptional() @IsBoolean() is_signatory?: boolean;
}

export class GuarantorDto {
  @IsIn(['personal', 'corporate']) kind: string;
  @IsString() @MaxLength(300) name: string;
  @IsOptional() @IsString() @MaxLength(30) nid?: string | null;
  @IsOptional() @IsString() @MaxLength(100) relationship?: string | null;
  @IsOptional() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @IsString() @MaxLength(50) phone?: string | null;
  @IsOptional() @IsNumber() @Min(0) net_worth?: number | null;
}

export class CodeDto {
  @IsInt() code_type_id: number;
  @IsInt() code_value_id: number;
}

export class RatingDto {
  @IsInt() rating_type_id: number;
  @IsString() @MaxLength(50) grade: string;
  @IsOptional() @IsNumber() score?: number | null;
  @Matches(DATE, dateMsg) rated_on: string;
  @IsOptional() @Matches(DATE, dateMsg) valid_until?: string | null;
}

export class CibDto {
  @IsString() @MaxLength(300) subject_name: string;
  @IsOptional() @Matches(DATE, dateMsg) inquiry_date?: string | null;
  @Matches(DATE, dateMsg) report_date: string;
  @IsIn(CIB_CLASSES) classification: string;
  @IsOptional() @IsNumber() @Min(0) outstanding?: number | null;
  @IsOptional() @IsNumber() @Min(0) overdue?: number | null;
  @IsOptional() @Matches(DATE, dateMsg) expiry_date?: string | null;
  @IsOptional() @IsString() remarks?: string | null;
}

/** The whole customer record as the maker submits it: profile plus every tab. */
export class CustomerDto {
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9-]{1,50}$/, { message: 'CBS ID may use letters, numbers and dash' }) cbs_id?: string | null;
  @IsString() @MaxLength(300) name: string;
  @IsIn(CUSTOMER_TYPES) customer_type: string;
  @IsIn(['conventional', 'islamic']) banking_mode: string;
  @IsInt() branch_id: number;
  @IsOptional() @IsInt() rm_user_id?: number | null;
  @IsOptional() @IsInt() customer_group_id?: number | null;
  @IsOptional() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @IsString() @MaxLength(50) phone?: string | null;
  @IsOptional() @IsEmail() email?: string | null;
  @IsOptional() @IsString() @MaxLength(50) tin?: string | null;
  @IsOptional() @IsString() @MaxLength(50) bin_vat?: string | null;
  @IsOptional() @IsString() @MaxLength(100) trade_license_no?: string | null;
  @IsOptional() @Matches(DATE, dateMsg) trade_license_expiry?: string | null;
  @IsOptional() @IsString() @MaxLength(100) registration_no?: string | null;
  @IsOptional() @Matches(DATE, dateMsg) incorporation_date?: string | null;
  @IsOptional() @IsString() @MaxLength(300) business_nature?: string | null;
  @IsOptional() @IsString() remarks?: string | null;

  @IsOptional() @IsArray() @IsInt({ each: true }) @ArrayMaxSize(500) branch_ids?: number[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => PersonDto) people?: PersonDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => GuarantorDto) guarantors?: GuarantorDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => CodeDto) codes?: CodeDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RatingDto) ratings?: RatingDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => CibDto) cib_reports?: CibDto[];

  /** The version the maker started from, to catch two people editing at once. */
  @IsOptional() @IsInt() version?: number;
}

export class RejectDto {
  @IsString() @MaxLength(2000) reason: string;
  @IsOptional() @IsInt() version?: number;
}

export class VersionDto {
  @IsOptional() @IsInt() version?: number;
}
