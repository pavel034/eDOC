import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateMsg = { message: '$property must be a date (YYYY-MM-DD)' };

export class VaultFileDto {
  @IsInt() documentation_id: number;
  @IsInt() location_id: number;
  @IsOptional() @IsString() @MaxLength(100) shelf?: string | null;
  @IsString() @MaxLength(500) description: string;
  @IsArray() @ArrayMaxSize(300) @IsString({ each: true }) item_keys: string[];
  @Matches(DATE, dateMsg) movement_date: string;
  @IsOptional() @IsString() @MaxLength(2000) remarks?: string | null;
}

export const MOVEMENT_TYPES = ['safe_in', 'requisition', 'temp_out', 'return', 'final_release'] as const;

export class MovementDto {
  @IsIn(MOVEMENT_TYPES) type: (typeof MOVEMENT_TYPES)[number];
  @Matches(DATE, dateMsg) movement_date: string;
  @IsOptional() @IsString() @MaxLength(1000) purpose?: string | null;
  @IsOptional() @IsString() @MaxLength(300) handed_to?: string | null;
  @IsOptional() @Matches(DATE, dateMsg) expected_return_date?: string | null;
  @IsOptional() @IsInt() requisition_id?: number | null;
  @IsOptional() @IsString() @MaxLength(2000) remarks?: string | null;
  /** Safe-in again after a rejection may move the file. */
  @IsOptional() @IsInt() location_id?: number;
  @IsOptional() @IsString() @MaxLength(100) shelf?: string | null;
}

export class ReasonDto {
  @IsString() @MaxLength(2000) reason: string;
}
