import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { FarmUpsertPayload } from '@krishecarbon/shared';
import { AuthUser } from '../auth/auth-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthGuard } from '../auth/auth.guard';
import { FarmsService } from './farms.service';

@Controller('farms')
@UseGuards(AuthGuard)
export class FarmsController {
  constructor(private readonly farmsService: FarmsService) {}

  /**
   * Without `page`: every visible farm (the app's sync uses this).
   * With `page`: one page for the portal, e.g.
   * ?page=2&pageSize=25&sort=name&dir=asc&name=s
   */
  @Get()
  list(
    @AuthUser() user: AuthenticatedUser,
    @Query() query: Record<string, string | undefined>,
  ) {
    if (query.page === undefined) return this.farmsService.findAll(user);
    return this.farmsService.findPage(user, {
      page: Number(query.page),
      pageSize: Number(query.pageSize),
      sort: query.sort,
      dir: query.dir,
      filters: {
        name: query.name,
        mobile: query.mobile,
        location: query.location,
        state: query.state,
      },
      selected: parseSelectedFilters(query.selected),
      record: query.record,
    });
  }

  /**
   * Same page as GET /farms?page=…, with Excel value filters in the body so a
   * long multi-select does not overflow the request URL.
   */
  @Post('page')
  listPage(
    @AuthUser() user: AuthenticatedUser,
    @Body()
    body: {
      page?: number;
      pageSize?: number;
      sort?: string;
      dir?: string;
      name?: string;
      mobile?: string;
      location?: string;
      state?: string;
      selected?: unknown;
      record?: string;
    },
  ) {
    return this.farmsService.findPage(user, {
      page: Number(body.page),
      pageSize: Number(body.pageSize),
      sort: body.sort,
      dir: body.dir,
      filters: {
        name: body.name,
        mobile: body.mobile,
        location: body.location,
        state: body.state,
      },
      selected: parseSelectedObject(body.selected),
      record: body.record,
    });
  }

  /** Distinct column values for the portal's Excel-style farmer filters. */
  @Get('filter-values')
  filterValues(
    @AuthUser() user: AuthenticatedUser,
    @Query('record') record?: string,
  ) {
    return this.farmsService.filterValues(user, record);
  }

  /** Is this mobile number free? Accepts any format, e.g. +91 98765 43210. */
  @Get('mobile-check')
  mobileCheck(
    @AuthUser() user: AuthenticatedUser,
    @Query('mobile') mobile: string,
    @Query('excludeId') excludeId?: string,
  ) {
    return this.farmsService.mobileAvailability(user, mobile ?? '', excludeId);
  }

  @Get(':id')
  getOne(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.farmsService.findById(user, id);
  }

  @Post()
  create(
    @AuthUser() user: AuthenticatedUser,
    @Body() body: FarmUpsertPayload,
  ) {
    return this.farmsService.create(user, body);
  }

  @Patch(':id')
  update(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: FarmUpsertPayload,
  ) {
    return this.farmsService.update(user, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.farmsService.remove(user, id);
  }
}

function parseSelectedFilters(raw: string | undefined) {
  if (!raw?.trim()) return undefined;
  try {
    return parseSelectedObject(JSON.parse(raw) as unknown);
  } catch {
    return undefined;
  }
}

function parseSelectedObject(raw: unknown) {
  if (!raw || typeof raw !== 'object') return undefined;
  const parsed = raw as Record<string, unknown>;
  const selected: Partial<Record<'name' | 'mobile' | 'location' | 'state', string[]>> = {};
  for (const key of ['name', 'mobile', 'location', 'state'] as const) {
    const values = parsed[key];
    if (!Array.isArray(values)) continue;
    selected[key] = values.filter((value): value is string => typeof value === 'string');
  }
  return selected;
}
