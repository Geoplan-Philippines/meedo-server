import {
  Body,
  Controller,
  Delete,
  Get,
  MaxFileSizeValidator,
  ParseFilePipe,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { CurrentOrganizationId } from '../../../common/decorators/current-organization-id.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { UpdateMyPasswordDTO, UpdateMyProfileDTO } from './dto/profile.dto';
import { type MyProfileResponse, ProfileSettingsService } from './profile.service';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

@ApiTags('Profile Settings')
@Controller('settings/profile')
export class ProfileSettingsController {
  constructor(private readonly profileService: ProfileSettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Get the signed-in employee profile and account details' })
  getMyProfile(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<MyProfileResponse> {
    return this.profileService.getMyProfile(organizationId, userId);
  }

  @Patch()
  @ApiOperation({ summary: 'Update the signed-in employee display name, bio, or photo URL' })
  updateMyProfile(
    @Body() body: UpdateMyProfileDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<MyProfileResponse> {
    return this.profileService.updateMyProfile(organizationId, userId, body);
  }

  @Post('photo')
  @UseInterceptors(FileInterceptor('file'))
  @ApiOperation({ summary: 'Upload a new profile photo via Cloudinary' })
  uploadMyPhoto(
    @UploadedFile(
      new ParseFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: MAX_AVATAR_BYTES })],
      }),
    )
    file: Express.Multer.File,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<{ image: string }> {
    return this.profileService.uploadMyPhoto(organizationId, userId, file);
  }

  @Delete('photo')
  @ApiOperation({ summary: 'Clear the signed-in employee profile photo back to the default placeholder' })
  clearMyPhoto(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<{ image: null }> {
    return this.profileService.clearMyPhoto(organizationId, userId);
  }

  @Patch('password')
  @ApiOperation({ summary: 'Change or set the signed-in employee password' })
  updateMyPassword(
    @Body() body: UpdateMyPasswordDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
    @Req() request: Request,
  ): Promise<{ message: string; hasPassword: true }> {
    return this.profileService.updateMyPassword(organizationId, userId, body, request.headers);
  }
}
