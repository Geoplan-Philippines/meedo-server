import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { NEW_RECORD_NAME_MAX_LENGTH } from '../../projects/utils/display-name';

export class CreateClientDTO {
  @ApiProperty({ maxLength: NEW_RECORD_NAME_MAX_LENGTH })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @IsNotEmpty() @MaxLength(NEW_RECORD_NAME_MAX_LENGTH)
  name!: string;
}
