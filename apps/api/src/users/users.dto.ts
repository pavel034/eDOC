import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';

export class CreateUserDto {
  @IsString() @Matches(/^[A-Za-z0-9._-]{2,100}$/, { message: 'User ID may use letters, numbers, dot, dash and underscore' })
  username: string;
  @IsString() @MaxLength(200) full_name: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(30) mobile?: string;
  @IsOptional() @IsString() @MaxLength(50) employee_id?: string;
  @IsOptional() @IsString() @MaxLength(100) designation?: string;
  @IsOptional() @IsString() @MaxLength(100) division?: string;
  @IsOptional() @IsString() @MaxLength(100) location?: string;
  @IsInt() home_branch_id: number;
  @IsIn(['local', 'ad']) auth_source: 'local' | 'ad';
  @IsOptional() @IsArray() @IsInt({ each: true }) group_ids?: number[];
  @IsOptional() @IsArray() @IsInt({ each: true }) branch_ids?: number[];
  /** Optional first password, which the user must change at first sign-in. Otherwise a link is emailed. */
  @IsOptional() @IsString() temporary_password?: string;
}

export class UpdateUserDto {
  @IsOptional() @IsString() @MaxLength(200) full_name?: string;
  @IsOptional() @IsEmail() email?: string | null;
  @IsOptional() @IsString() @MaxLength(30) mobile?: string | null;
  @IsOptional() @IsString() @MaxLength(50) employee_id?: string | null;
  @IsOptional() @IsString() @MaxLength(100) designation?: string | null;
  @IsOptional() @IsString() @MaxLength(100) division?: string | null;
  @IsOptional() @IsString() @MaxLength(100) location?: string | null;
  @IsOptional() @IsInt() home_branch_id?: number;
  @IsOptional() @IsIn(['local', 'ad']) auth_source?: 'local' | 'ad';
}

export class SetIdsDto {
  @IsArray() @IsInt({ each: true }) ids: number[];
}

export class PermissionOverrideDto {
  @IsString() code: string;
  @IsBoolean() grant: boolean;
}

export class SetOverridesDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => PermissionOverrideDto)
  overrides: PermissionOverrideDto[];
}

export class ResetPasswordDto {
  @IsOptional() @IsString() temporary_password?: string;
}
