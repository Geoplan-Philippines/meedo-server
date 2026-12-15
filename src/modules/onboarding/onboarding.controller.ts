import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  MaxFileSizeValidator,
  ParseFilePipe,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRoles } from '@thallesp/nestjs-better-auth';

import { CurrentOrganizationId } from '../../common/decorators/current-organization-id.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CompleteOnboardingDTO, UpdateMyBioDTO, UpdateOnboardingSettingsDTO } from './dto/onboarding.dto';
import type { OnboardingContentData } from './onboarding-defaults';
import {
  OnboardingService,
  type OnboardingGuideResponse,
  type OnboardingStatusResponse,
} from './onboarding.service';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

@ApiTags('Onboarding')
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @Get('guide')
  @ApiOperation({ summary: 'Get the organization onboarding guide, org chart, and attendance summary' })
  getGuide(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<OnboardingGuideResponse> {
    return this.onboardingService.getGuide(organizationId, userId);
  }

  @Get('status')
  @ApiOperation({ summary: 'Get the caller onboarding prompt and completion status' })
  getStatus(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<OnboardingStatusResponse> {
    return this.onboardingService.getStatus(organizationId, userId);
  }

  @Post('complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark onboarding complete for the caller and optionally save bio' })
  completeOnboarding(
    @Body() body: CompleteOnboardingDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<OnboardingStatusResponse & { bio: string | null }> {
    return this.onboardingService.completeOnboarding(organizationId, userId, body);
  }

  @Post('dismiss')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dismiss auto-launch onboarding modal for the caller' })
  dismissOnboarding(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<OnboardingStatusResponse> {
    return this.onboardingService.dismissOnboarding(organizationId, userId);
  }

  @Patch('me/bio')
  @ApiOperation({ summary: 'Update the caller bio shown in the company directory and org chart' })
  updateMyBio(
    @Body() body: UpdateMyBioDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<{ bio: string | null }> {
    return this.onboardingService.updateMyBio(organizationId, userId, body);
  }

  @Post('me/photo')
  @UseInterceptors(FileInterceptor('file'))
  @ApiOperation({ summary: 'Upload and save the caller profile photo via Cloudinary' })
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
    return this.onboardingService.uploadMyPhoto(organizationId, userId, file);
  }

  @Get('settings')
  @OrgRoles(['owner', 'admin'])
  @ApiOperation({ summary: 'Get editable onboarding settings for the active organization' })
  getSettings(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<OnboardingContentData> {
    return this.onboardingService.getSettings(organizationId, userId);
  }

  @Put('settings')
  @OrgRoles(['owner', 'admin'])
  @ApiOperation({ summary: 'Create or update onboarding content settings for the active organization' })
  updateSettings(
    @Body() body: UpdateOnboardingSettingsDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<OnboardingContentData> {
    return this.onboardingService.updateSettings(organizationId, userId, body);
  }

  @Post('settings/reset-defaults')
  @HttpCode(HttpStatus.OK)
  @OrgRoles(['owner', 'admin'])
  @ApiOperation({ summary: 'Reset organization onboarding settings back to default content' })
  resetDefaults(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<OnboardingContentData> {
    return this.onboardingService.resetDefaults(organizationId, userId);
  }
}
