import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class UpdateTeamMemberDTO {
  @ApiProperty({ description: 'Whether this member is a lead for the team/department' })
  @IsBoolean()
  isLead!: boolean;
}
