import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createReadStream } from 'node:fs';
import type { Response } from 'express';
import { Ctx, RequirePermissions } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import { RejectDto, VersionDto } from '../customers/customers.dto';
import { CreateDocumentationDto, DecisionDto, DocumentationDto, EditRequestDto, SscDto, UploadDto } from './documentation.dto';
import { DocumentationService } from './documentation.service';
import { SscService } from './ssc.service';

/** Upload size is checked again against the documents.max_file_mb setting; this is the hard ceiling. */
const HARD_LIMIT = 50 * 1024 * 1024; // matches client_max_body_size in apps/web/nginx.conf

function attachment(res: Response, name: string, mime: string, inline = false) {
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

@Controller('documentation')
export class DocumentationController {
  constructor(private readonly docs: DocumentationService) {}

  @RequirePermissions('documentation.view')
  @Get()
  list(@Ctx() ctx: RequestContext, @Query('q') q?: string, @Query('status') status?: string, @Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    return this.docs.list(ctx, { q, status, page: page ? Number(page) : undefined, pageSize: pageSize ? Number(pageSize) : undefined });
  }

  @RequirePermissions('documentation.view')
  @Get('edit-requests')
  editRequests(@Ctx() ctx: RequestContext, @Query('status') status?: string) {
    return this.docs.editRequests(ctx, status);
  }

  @RequirePermissions('documentation.approve_edit')
  @Post('edit-requests/:rid/approve')
  approve(@Ctx() ctx: RequestContext, @Param('rid', ParseIntPipe) rid: number, @Body() dto: DecisionDto) {
    return this.docs.decideEdit(ctx, rid, true, dto.note);
  }

  @RequirePermissions('documentation.approve_edit')
  @Post('edit-requests/:rid/decline')
  decline(@Ctx() ctx: RequestContext, @Param('rid', ParseIntPipe) rid: number, @Body() dto: DecisionDto) {
    return this.docs.decideEdit(ctx, rid, false, dto.note);
  }

  @RequirePermissions('documentation.maker')
  @Post('edit-requests/:rid/cancel')
  cancelEdit(@Ctx() ctx: RequestContext, @Param('rid', ParseIntPipe) rid: number) {
    return this.docs.cancelEdit(ctx, rid);
  }

  @RequirePermissions('documentation.view')
  @Get('by-sanction/:sanctionId')
  async bySanction(@Ctx() ctx: RequestContext, @Param('sanctionId', ParseIntPipe) sanctionId: number) {
    return { documentation: await this.docs.getBySanction(ctx, sanctionId) };
  }

  @RequirePermissions('documentation.view')
  @Get('carry-forward/:sanctionId')
  carryForward(@Ctx() ctx: RequestContext, @Param('sanctionId', ParseIntPipe) sanctionId: number) {
    return this.docs.carryForwardOptions(ctx, sanctionId);
  }

  @RequirePermissions('documentation.view')
  @Get('files/:fileId')
  async download(@Ctx() ctx: RequestContext, @Param('fileId', ParseIntPipe) fileId: number, @Res({ passthrough: true }) res: Response, @Query('inline') inline?: string) {
    const f = await this.docs.fileForDownload(ctx, fileId);
    attachment(res, f.name, f.mime, inline === '1' && /^(application\/pdf|image\/(png|jpeg))$/.test(f.mime));
    return new StreamableFile(createReadStream(f.abs));
  }

  @RequirePermissions('documentation.maker')
  @Delete('files/:fileId')
  deleteFile(@Ctx() ctx: RequestContext, @Param('fileId', ParseIntPipe) fileId: number) {
    return this.docs.deleteFile(ctx, fileId);
  }

  @RequirePermissions('documentation.view')
  @Get(':id')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.docs.get(ctx, id);
  }

  @RequirePermissions('documentation.maker')
  @Get(':id/missing-policy-lines')
  missingPolicyLines(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.docs.missingPolicyLines(ctx, id);
  }

  @RequirePermissions('documentation.view')
  @Get(':id/history')
  history(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.docs.history(ctx, id);
  }

  @RequirePermissions('documentation.maker')
  @Post()
  create(@Ctx() ctx: RequestContext, @Body() dto: CreateDocumentationDto) {
    return this.docs.create(ctx, dto);
  }

  @RequirePermissions('documentation.maker')
  @Put(':id')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: DocumentationDto) {
    return this.docs.update(ctx, id, dto);
  }

  @RequirePermissions('documentation.maker')
  @Post(':id/files')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: HARD_LIMIT, files: 1 } }))
  upload(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: UploadDto, @UploadedFile() file?: { originalname: string; mimetype: string; size: number; buffer: Buffer }) {
    return this.docs.upload(ctx, id, dto.item_key, file);
  }

  @RequirePermissions('documentation.maker')
  @Post(':id/submit')
  submit(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.docs.submit(ctx, id, dto.version);
  }

  @RequirePermissions('documentation.maker')
  @Post(':id/withdraw')
  withdraw(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.docs.withdraw(ctx, id, dto.version);
  }

  @RequirePermissions('documentation.maker')
  @Post(':id/discard')
  discard(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.docs.discard(ctx, id, dto.version);
  }

  @RequirePermissions('documentation.maker')
  @Post(':id/edit-requests')
  requestEdit(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: EditRequestDto) {
    return this.docs.requestEdit(ctx, id, dto.reason);
  }

  @RequirePermissions('documentation.maker')
  @Delete(':id')
  remove(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.docs.remove(ctx, id);
  }

  @RequirePermissions('documentation.checker')
  @Post(':id/verify')
  verify(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.docs.verify(ctx, id, dto.version);
  }

  @RequirePermissions('documentation.checker')
  @Post(':id/reject')
  reject(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: RejectDto) {
    return this.docs.reject(ctx, id, dto.reason, dto.version);
  }
}

@Controller('ssc')
export class SscController {
  constructor(private readonly ssc: SscService) {}

  @RequirePermissions('ssc.maker')
  @Post()
  generate(@Ctx() ctx: RequestContext, @Body() dto: SscDto) {
    return this.ssc.generate(ctx, dto);
  }

  @RequirePermissions('documentation.view')
  @Get(':id')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.ssc.get(ctx, id);
  }

  @RequirePermissions('documentation.view')
  @Get(':id/pdf')
  async pdf(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Res({ passthrough: true }) res: Response) {
    const { buffer, name } = await this.ssc.pdf(ctx, id);
    attachment(res, name, 'application/pdf', true);
    return new StreamableFile(buffer);
  }

  @RequirePermissions('ssc.checker')
  @Post(':id/verify')
  verify(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.ssc.verify(ctx, id, dto.version);
  }

  @RequirePermissions('ssc.checker')
  @Post(':id/reject')
  reject(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: RejectDto) {
    return this.ssc.reject(ctx, id, dto.reason);
  }

  @RequirePermissions('ssc.maker')
  @Post(':id/cancel')
  cancel(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.ssc.cancel(ctx, id);
  }
}
