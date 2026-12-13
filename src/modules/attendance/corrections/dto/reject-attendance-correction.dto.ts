import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

import { CORRECTION_REASON_MAX_LENGTH } from './request-attendance-correction.dto';

export class RejectAttendanceCorrectionDTO {
  @ApiProperty({ maxLength: CORRECTION_REASON_MAX_LENGTH })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Say why the correction is rejected.' })
  @MaxLength(CORRECTION_REASON_MAX_LENGTH)
  note!: string;
}
