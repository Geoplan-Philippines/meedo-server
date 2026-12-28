import {
  Body,
  Controller,
  Get,
  MaxFileSizeValidator,
  ParseFilePipe,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { OrgRoles, Session } from '@thallesp/nestjs-better-auth';
import type { UserSession } from '@thallesp/nestjs-better-auth';

import { CurrentOrganizationId } from '../../../common/decorators/current-organization-id.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { getActiveOrganizationId } from '../../../common/utils/active-organization';
import { UpdateOrganizationDTO } from './dto/update-organization.dto';
import { OrganizationSettingsService } from './organization.service';

const MAX_LOGO_BYTES = 5 * 1024 * 1024;

@Controller('settings/organization')
export class OrganizationSettingsController {
  constructor(private readonly orgService: OrganizationSettingsService) {}

  @Get()
  @OrgRoles(['owner', 'admin', 'member'])
  getOrganization(@Session() session: UserSession) {
    return this.orgService.getOrganization(getActiveOrganizationId(session));
  }

  @Patch()
  @OrgRoles(['owner', 'admin'])
  updateOrganization(
    @Body() body: UpdateOrganizationDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.orgService.updateOrganization(organizationId, body, userId);
  }

  @Post('logo')
  @OrgRoles(['owner', 'admin'])
  @UseInterceptors(FileInterceptor('file'))
  uploadLogo(
    @UploadedFile(
      new ParseFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: MAX_LOGO_BYTES })],
      }),
    )
    file: Express.Multer.File,
    @Session() session: UserSession,
  ) {
    return this.orgService.uploadLogo(file, getActiveOrganizationId(session));
  }
}
