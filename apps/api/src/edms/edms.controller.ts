import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query, Res, StreamableFile, UploadedFile, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { createReadStream } from 'node:fs';
import type { Response } from 'express';
import { Ctx, RequirePermissions } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import { EdmsService, type DocumentFilter, type DocumentMeta, type UploadedFile as File } from './edms.service';
import { InboxService } from './inbox.service';

const HARD_LIMIT = 50 * 1024 * 1024; // matches client_max_body_size in apps/web/nginx.conf
const MAX_FILES = 20;

function attachment(res: Response, name: string, mime: string, inline: boolean) {
  res.setHeader('Content-Type', inline ? mime : 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

const num = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));
const nullableNum = (v: unknown) => (v === '' || v === 'null' ? null : num(v));

/** Multipart forms send everything as text: turn the fields into document details. */
function metaFrom(body: Record<string, any>): DocumentMeta {
  const m: DocumentMeta = {};
  for (const k of ['title', 'subject', 'description', 'document_date', 'reference_no', 'status', 'confidentiality', 'retention_until', 'expiry_date'] as const) {
    if (body[k] !== undefined) (m as any)[k] = body[k] === '' ? null : String(body[k]);
  }
  if (m.title === null) m.title = undefined;
  for (const k of ['department_id', 'branch_id', 'responsible_user_id'] as const) if (body[k] !== undefined) m[k] = nullableNum(body[k]);
  for (const k of ['category_id', 'owner_id'] as const) if (body[k] !== undefined && body[k] !== '') m[k] = Number(body[k]);
  for (const k of ['category_id', 'department_id', 'branch_id', 'responsible_user_id', 'owner_id'] as const) {
    if (m[k] !== undefined && m[k] !== null && !Number.isInteger(m[k])) throw new BadRequestException(`${k} must be a number`);
  }
  if (body.tags !== undefined) {
    const t = body.tags;
    m.tags = Array.isArray(t) ? t.map(String) : typeof t === 'string' ? (t.trim().startsWith('[') ? JSON.parse(t) : t.split(',')) : [];
  }
  return m;
}

function filterFrom(q: Record<string, any>): DocumentFilter {
  return {
    q: q.q || undefined, category_id: num(q.category_id), department_id: num(q.department_id), branch_id: num(q.branch_id), status: q.status || undefined,
    confidentiality: q.confidentiality || undefined, owner_id: num(q.owner_id), tag: q.tag || undefined, from: q.from || undefined, to: q.to || undefined,
    archived: q.archived === 'only' || q.archived === 'include' ? q.archived : undefined, mine: q.mine === '1' || q.mine === 'true',
    page: num(q.page), pageSize: num(q.pageSize), sort: q.sort || undefined,
  };
}

@Controller('edms')
export class EdmsController {
  constructor(private readonly edms: EdmsService) {}

  @RequirePermissions('edms.view')
  @Get('documents')
  list(@Ctx() ctx: RequestContext, @Query() q: Record<string, any>) {
    return this.edms.list(ctx, filterFrom(q));
  }

  @RequirePermissions('edms.view')
  @Get('stats')
  stats(@Ctx() ctx: RequestContext) {
    return this.edms.stats(ctx);
  }

  @RequirePermissions('edms.view')
  @Get('lookups')
  lookups() {
    return this.edms.lookups();
  }

  @RequirePermissions('edms.view')
  @Get('recent')
  recent(@Ctx() ctx: RequestContext) {
    return this.edms.recent(ctx);
  }

  @RequirePermissions('edms.view')
  @Get('documents/:id')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.edms.get(ctx, id);
  }

  @RequirePermissions('edms.upload')
  @Post('documents')
  @UseInterceptors(FilesInterceptor('files', MAX_FILES, { limits: { fileSize: HARD_LIMIT } }))
  upload(@Ctx() ctx: RequestContext, @UploadedFiles() files: File[] | undefined, @Body() body: Record<string, any>) {
    return this.edms.upload(ctx, files ?? [], metaFrom(body), body.allow_duplicates === '1' || body.allow_duplicates === 'true');
  }

  @RequirePermissions('edms.view')
  @Put('documents/:id')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() body: Record<string, any>) {
    return this.edms.update(ctx, id, metaFrom(body));
  }

  @RequirePermissions('edms.upload')
  @Post('documents/:id/versions')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: HARD_LIMIT } }))
  version(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @UploadedFile() file: File | undefined, @Body('note') note?: string) {
    return this.edms.newVersion(ctx, id, file, note);
  }

  @RequirePermissions('edms.archive')
  @Post('documents/:id/archive')
  archive(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.edms.archive(ctx, id, false);
  }

  @RequirePermissions('edms.archive')
  @Post('documents/:id/restore')
  restore(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.edms.archive(ctx, id, true);
  }

  @RequirePermissions('edms.delete')
  @Delete('documents/:id')
  async remove(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    await this.edms.remove(ctx, id);
    return { ok: true };
  }

  @RequirePermissions('edms.view')
  @Put('documents/:id/access')
  access(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() body: { grants?: Array<{ principal_type: string; principal_id: number; can_download?: boolean }> }) {
    if (!Array.isArray(body.grants)) throw new BadRequestException('grants must be a list');
    return this.edms.setAccess(ctx, id, body.grants);
  }

  @RequirePermissions('edms.view')
  @Post('duplicates')
  duplicates(@Ctx() ctx: RequestContext, @Body() body: { sha256?: string[] }) {
    const hashes = (body.sha256 ?? []).filter((h) => /^[a-f0-9]{64}$/.test(h)).slice(0, 100);
    return this.edms.duplicates(ctx, hashes);
  }

  @RequirePermissions('edms.view')
  @Get('versions/:vid/file')
  async file(@Ctx() ctx: RequestContext, @Param('vid', ParseIntPipe) vid: number, @Res({ passthrough: true }) res: Response, @Query('inline') inline?: string) {
    const wantInline = inline === '1';
    const f = await this.edms.fileForDownload(ctx, vid, wantInline);
    attachment(res, f.name, f.mime, wantInline && /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain)$/.test(f.mime));
    return new StreamableFile(createReadStream(f.abs));
  }

  @RequirePermissions('edms.view')
  @Get('saved-searches')
  saved(@Ctx() ctx: RequestContext) {
    return this.edms.savedSearches(ctx);
  }

  @RequirePermissions('edms.view')
  @Post('saved-searches')
  save(@Ctx() ctx: RequestContext, @Body() body: { name?: string; query?: Record<string, unknown> }) {
    if (!body.name?.trim()) throw new BadRequestException('Name the search');
    return this.edms.saveSearch(ctx, body.name.trim(), body.query ?? {});
  }

  @RequirePermissions('edms.view')
  @Delete('saved-searches/:id')
  async unsave(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    await this.edms.deleteSearch(ctx, id);
    return { ok: true };
  }
}

/** In-app notifications and the top bar's search box: open to every signed-in user. */
@Controller()
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get('notifications')
  list(@Ctx() ctx: RequestContext, @Query('unread') unread?: string) {
    return this.inbox.list(ctx, unread === '1');
  }

  @Post('notifications/:id/read')
  read(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.inbox.markRead(ctx, id);
  }

  @Post('notifications/read-all')
  readAll(@Ctx() ctx: RequestContext) {
    return this.inbox.markRead(ctx);
  }

  @Get('search/global')
  search(@Ctx() ctx: RequestContext, @Query('q') q?: string) {
    return this.inbox.globalSearch(ctx, q ?? '');
  }
}
