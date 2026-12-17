import { IsOptional, IsUUID } from 'class-validator';

export class GetClientIntakeLinksQueryDTO {
  /** Only links locked to this project. */
  @IsOptional()
  @IsUUID()
  projectId?: string;
}
