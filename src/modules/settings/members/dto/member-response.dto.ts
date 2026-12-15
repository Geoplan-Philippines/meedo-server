import { ApiProperty } from '@nestjs/swagger';

class TeamRefDTO {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

class MemberTeamMemberDTO {
  @ApiProperty() isLead!: boolean;
  @ApiProperty({ type: TeamRefDTO }) team!: TeamRefDTO;
}

class MemberUserDTO {
  @ApiProperty() id!: string;
  @ApiProperty({ nullable: true, type: String }) name!: string | null;
  @ApiProperty() email!: string;
  @ApiProperty({ nullable: true, type: String }) image!: string | null;
  @ApiProperty({ type: [MemberTeamMemberDTO] }) teamMembers!: MemberTeamMemberDTO[];
}

class MemberDeploymentDTO {
  @ApiProperty() deploymentId!: string;
  @ApiProperty() deploymentName!: string;
  @ApiProperty() clientId!: string;
  @ApiProperty() clientName!: string;
  @ApiProperty({ example: '2026-06-30', description: 'Inclusive' }) endDate!: string;
}

/** A member row in `GET /settings/members`. */
export class MemberListRowDTO {
  @ApiProperty() id!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty() userId!: string;
  @ApiProperty({ enum: ['member', 'admin', 'owner'] }) role!: string;
  @ApiProperty({ nullable: true, type: String }) jobTitle!: string | null;
  @ApiProperty() onboardingRequired!: boolean;
  @ApiProperty({ nullable: true, type: Date }) onboardingCompletedAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) onboardingDismissedAt!: Date | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ type: MemberUserDTO }) user!: MemberUserDTO;
  @ApiProperty({ type: [MemberDeploymentDTO], description: 'Client deployments active today; empty means internal today' })
  deployments!: MemberDeploymentDTO[];
}
