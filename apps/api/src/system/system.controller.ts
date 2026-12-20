import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { IsEmail, IsString, Matches, MaxLength } from 'class-validator';
import { contextOf, type AuthedRequest } from '../common/auth-user';
import { RequirePermissions } from '../common/decorators';
import { SystemService } from './system.service';

class TestEmailDto { @IsEmail() to: string; }
class TestAdDto { @IsString() @MaxLength(100) username: string; @IsString() @MaxLength(200) password: string; }
class TestCbsDto { @IsString() @Matches(/^[A-Za-z0-9-]{1,50}$/) cbs_id: string; }

@Controller('system')
@RequirePermissions('system.check')
export class SystemController {
  constructor(private readonly system: SystemService) {}

  @Get('status')
  status() {
    return this.system.status();
  }

  @Post('test-email')
  testEmail(@Req() req: AuthedRequest, @Body() dto: TestEmailDto) {
    return this.system.testEmail(contextOf(req), dto.to);
  }

  @Post('test-ad')
  testAd(@Req() req: AuthedRequest, @Body() dto: TestAdDto) {
    return this.system.testAd(contextOf(req), dto.username, dto.password);
  }

  @Post('test-cbs')
  testCbs(@Req() req: AuthedRequest, @Body() dto: TestCbsDto) {
    return this.system.testCbs(contextOf(req), dto.cbs_id);
  }
}
