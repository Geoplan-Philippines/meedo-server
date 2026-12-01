import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';
import { NEW_RECORD_NAME_MAX_LENGTH } from '../utils/display-name';

export class CreateProjectDTO {
  @ApiProperty({ maxLength: NEW_RECORD_NAME_MAX_LENGTH })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @IsNotEmpty() @MaxLength(NEW_RECORD_NAME_MAX_LENGTH)
  name!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientId!: string;
}
