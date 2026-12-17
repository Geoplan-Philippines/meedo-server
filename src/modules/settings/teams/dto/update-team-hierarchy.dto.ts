import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsUUID, ValidateIf, ValidateNested } from 'class-validator';

const MAX_HIERARCHY_CHANGES = 500;

export class TeamParentChangeDTO {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  teamId!: string;

  @ApiProperty({ nullable: true, type: String, format: 'uuid', description: 'The team it reports to; null makes it top-level.' })
  @ValidateIf((change: TeamParentChangeDTO) => change.parentTeamId !== null)
  @IsUUID()
  parentTeamId!: string | null;
}

export class UpdateTeamHierarchyDTO {
  @ApiProperty({ type: [TeamParentChangeDTO] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_HIERARCHY_CHANGES)
  @ArrayUnique((change: TeamParentChangeDTO) => change?.teamId, { message: 'Each team can only be moved once per save.' })
  @ValidateNested({ each: true })
  @Type(() => TeamParentChangeDTO)
  changes!: TeamParentChangeDTO[];
}
