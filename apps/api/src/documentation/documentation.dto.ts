import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateMsg = { message: '$property must be a date (YYYY-MM-DD)' };
const KEY = /^[A-Za-z0-9_-]{1,40}$/;

export const DOC_STATUSES = ['pending', 'obtained', 'deferred', 'waived', 'inadequate'] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

export class DocSubItemDto {
  @IsString() @Matches(KEY) key: string;
  /** What this sub-item is, e.g. the guarantor's name or the policy number. */
  @IsString() @MaxLength(300) label: string;
  @IsOptional() @IsBoolean() mandatory?: boolean;
  @IsIn(DOC_STATUSES) status: DocStatus;
  @IsOptional() @Matches(DATE, dateMsg) obtained_date?: string | null;
  @IsOptional() @Matches(DATE, dateMsg) expiry_date?: string | null;
  @IsOptional() @Matches(DATE, dateMsg) deferred_until?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) remarks?: string | null;
}

export const DOC_SECTIONS = ['general', 'borrower', 'facility', 'security'] as const;
export type DocSection = (typeof DOC_SECTIONS)[number];

export class DocItemDto {
  @IsString() @Matches(KEY) key: string;
  @IsInt() document_title_id: number;
  /** CRM policy grouping: general, borrower, a facility or a collateral. */
  @IsOptional() @IsIn(DOC_SECTIONS) section?: DocSection | null;
  /** The facility or security key, for facility and security lines. */
  @IsOptional() @Matches(KEY) section_ref?: string | null;
  @IsOptional() @IsBoolean() mandatory?: boolean;
  @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) facility_keys: string[];
  @IsIn(DOC_STATUSES) status: DocStatus;
  @IsOptional() @Matches(DATE, dateMsg) obtained_date?: string | null;
  @IsOptional() @Matches(DATE, dateMsg) expiry_date?: string | null;
  @IsOptional() @Matches(DATE, dateMsg) deferred_until?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) remarks?: string | null;
  /** Set when the line was carried forward from another sanction's checklist. */
  @IsOptional() @IsInt() carried_from_item_id?: number | null;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => DocSubItemDto) sub_items?: DocSubItemDto[];
}

export class DocumentationDto {
  @IsOptional() @IsInt() version?: number;
  @IsOptional() @IsString() @MaxLength(4000) remarks?: string | null;
  @IsArray() @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => DocItemDto) items: DocItemDto[];
}

export class CreateDocumentationDto {
  @IsInt() sanction_id: number;
  /** Defaults to the template chosen on the sanction. */
  @IsOptional() @IsInt() checklist_template_id?: number | null;
  /** Copy the whole checklist (with files) from another verified checklist of the same customer. */
  @IsOptional() @IsInt() carry_from_documentation_id?: number | null;
}

export class EditRequestDto {
  @IsOptional() @IsInt() version?: number;
  @IsString() @MaxLength(2000) reason: string;
}

export class DecisionDto {
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

export class UploadDto {
  @IsString() @Matches(KEY) item_key: string;
}

export class SscDto {
  @IsInt() documentation_id: number;
  @IsIn(['clean', 'conditional']) kind: 'clean' | 'conditional';
  @Matches(DATE, dateMsg) ssc_date: string;
  @IsOptional() @IsInt() ssc_template_id?: number;
}
