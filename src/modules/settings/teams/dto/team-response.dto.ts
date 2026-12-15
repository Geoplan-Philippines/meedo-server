import { ApiProperty } from '@nestjs/swagger';

class ParentTeamRefDTO {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

class TeamLeadDTO {
  @ApiProperty() userId!: string;
  @ApiProperty({ nullable: true, type: String }) name!: string | null;
  @ApiProperty() email!: string;
  @ApiProperty({ nullable: true, type: String }) image!: string | null;
}

/** A team row in `GET /settings/teams` and `PATCH /settings/teams/:teamId`. */
export class TeamListRowDTO {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty({ nullable: true, type: String }) parentTeamId!: string | null;
  @ApiProperty({ nullable: true, type: ParentTeamRefDTO }) parentTeam!: ParentTeamRefDTO | null;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({ nullable: true, type: String }) welcomeMessage!: string | null;
  @ApiProperty() sortOrder!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
  @ApiProperty() memberCount!: number;
  @ApiProperty({ type: [TeamLeadDTO] }) leads!: TeamLeadDTO[];
}
