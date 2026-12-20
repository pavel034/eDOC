import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { AllowPasswordChange, Ctx, Public } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import { AuthService } from './auth.service';

class LoginDto {
  @IsString() @MinLength(1) @MaxLength(100) username: string;
  @IsString() @MaxLength(200) password: string;
}
class ChangePasswordDto {
  @IsString() currentPassword: string;
  @IsString() @MaxLength(200) newPassword: string;
}
class ForgotDto {
  @IsString() @MinLength(1) @MaxLength(200) identifier: string;
}
class ResetDto {
  @IsString() token: string;
  @IsString() @MaxLength(200) newPassword: string;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Ctx() ctx: RequestContext, @Body() body: LoginDto) {
    return this.auth.login(ctx, body.username, body.password);
  }

  @AllowPasswordChange()
  @Get('me')
  me(@Ctx() ctx: RequestContext) {
    return this.auth.me(ctx);
  }

  @AllowPasswordChange()
  @Post('change-password')
  @HttpCode(200)
  changePassword(@Ctx() ctx: RequestContext, @Body() body: ChangePasswordDto) {
    return this.auth.changePassword(ctx, body.currentPassword, body.newPassword);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(200)
  async forgot(@Ctx() ctx: RequestContext, @Body() body: ForgotDto) {
    await this.auth.sendResetLink(ctx, body.identifier, 'forgot');
    return { message: 'If the user ID has an email address, a link to set a new password has been sent.' };
  }

  @Public()
  @Post('reset-password')
  @HttpCode(200)
  async reset(@Ctx() ctx: RequestContext, @Body() body: ResetDto) {
    await this.auth.resetPassword(ctx, body.token, body.newPassword);
    return { message: 'Password changed. You can sign in now.' };
  }
}
