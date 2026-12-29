import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';

import { OrgRoles, Public, Session } from '@thallesp/nestjs-better-auth';
import type { UserSession } from '@thallesp/nestjs-better-auth';

import { AdminService } from './admin.service';
import { InviteMemberDTO } from './dto/invite-member.dto';
import { SetPasswordDTO } from './dto/set-password.dto';
import { UpdateMemberDTO } from './dto/update-member.dto';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  // ---------------------------------------------------------------------------
  // Invite & invitation management
  // ---------------------------------------------------------------------------

  @Post('invite-member')
  @OrgRoles(['owner', 'admin'])
  inviteMember(
    @Body() body: InviteMemberDTO,
    @Session() session: UserSession,
  ) {
    const organizationId = this.getActiveOrganizationId(session);
    const inviterId = this.getUserId(session);
    return this.adminService.inviteMember(body, organizationId, inviterId);
  }

  @Get('invitations/mine')
  getMyInvitations(@Session() session: UserSession) {
    const email = session.user?.email;
    if (!email) throw new ForbiddenException('Sign in again. This session has no user.');
    return this.adminService.getMyInvitations(email as string);
  }

  @Get('invitations')
  @OrgRoles(['owner', 'admin'])
  listInvitations(@Session() session: UserSession) {
    return this.adminService.listInvitations(this.getActiveOrganizationId(session));
  }

  @Delete('invitations/:invitationId')
  @OrgRoles(['owner', 'admin'])
  cancelInvitation(
    @Param('invitationId') invitationId: string,
    @Session() session: UserSession,
  ) {
    return this.adminService.cancelInvitation(invitationId, this.getActiveOrganizationId(session), this.getUserId(session));
  }

  @Public()
  @Get('invitations/:invitationId/details')
  getInvitationDetails(@Param('invitationId') invitationId: string) {
    return this.adminService.getInvitationDetails(invitationId);
  }

  @Public()
  @Get('invitations/:invitationId/preview')
  getInvitationPreview(@Param('invitationId') invitationId: string) {
    return this.adminService.getInvitationPreview(invitationId);
  }

  // ---------------------------------------------------------------------------
  // Password management (any authenticated user)
  // ---------------------------------------------------------------------------

  @Patch('account/password')
  async setPassword(
    @Body() body: SetPasswordDTO,
    @Session() session: UserSession,
    @Req() request: Request,
  ) {
    if (!session?.user?.id) {
      throw new UnauthorizedException('Sign in first.');
    }
    return this.adminService.setPassword(body, request.headers);
  }

  // ---------------------------------------------------------------------------
  // Member management
  // ---------------------------------------------------------------------------

  @Get('members/:memberId')
  @OrgRoles(['owner', 'admin'])
  getMember(
    @Param('memberId') memberId: string,
    @Session() session: UserSession,
  ) {
    return this.adminService.getMember(
      memberId,
      this.getActiveOrganizationId(session),
    );
  }

  @Patch('members/:memberId')
  @OrgRoles(['owner', 'admin'])
  updateMember(
    @Param('memberId') memberId: string,
    @Body() body: UpdateMemberDTO,
    @Session() session: UserSession,
  ) {
    return this.adminService.updateMember(
      memberId,
      body,
      this.getActiveOrganizationId(session),
      this.getUserId(session),
    );
  }

  @Patch('members/:memberId/deactivate')
  @OrgRoles(['owner', 'admin'])
  deactivateMember(
    @Param('memberId') memberId: string,
    @Session() session: UserSession,
  ) {
    return this.adminService.deactivateMember(
      memberId,
      this.getActiveOrganizationId(session),
      this.getUserId(session),
    );
  }

  @Post('members/:memberId/photo')
  @OrgRoles(['owner', 'admin'])
  @UseInterceptors(FileInterceptor('file'))
  uploadMemberPhoto(
    @Param('memberId') memberId: string,
    @UploadedFile(
      new ParseFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: MAX_AVATAR_BYTES })],
      }),
    )
    file: Express.Multer.File,
    @Session() session: UserSession,
  ) {
    return this.adminService.uploadMemberPhoto(
      memberId,
      file,
      this.getActiveOrganizationId(session),
    );
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private getActiveOrganizationId(session: UserSession): string {
    const { activeOrganizationId } = session.session as { activeOrganizationId?: string };
    if (!activeOrganizationId) {
      throw new ForbiddenException('Select an organization first.');
    }
    return activeOrganizationId;
  }

  private getUserId(session: UserSession): string {
    const id = session.user?.id;
    if (!id) throw new ForbiddenException('Sign in again. This session has no user.');
    return id as string;
  }
}
