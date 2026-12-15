import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class UpdateTeamDTO {
  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf((o) => o.name !== undefined)
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Team name cannot be empty' })
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ nullable: true, type: String, format: 'uuid' })
  @IsOptional()
  @IsUUID()
  parentTeamId?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: 1000 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: 1000 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(1000)
  welcomeMessage?: string | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 999 })
  @ValidateIf((o) => o.sortOrder !== undefined)
  @IsInt()
  @Min(0)
  @Max(999)
  sortOrder?: number;
}
