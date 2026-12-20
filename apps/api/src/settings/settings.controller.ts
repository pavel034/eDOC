import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { Ctx, Public, RequirePermissions } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import { SettingsService } from './settings.service';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Public()
  @Get('public')
  publicSettings() {
    return this.settings.publicSettings();
  }

  @RequirePermissions('settings.view')
  @Get()
  all() {
    return this.settings.all();
  }

  @RequirePermissions('settings.edit')
  @Put(':key')
  set(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() body: { value: unknown }) {
    return this.settings.set(ctx, key, body.value);
  }
}
