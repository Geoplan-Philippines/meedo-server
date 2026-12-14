import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AttendanceCorrectionKind } from '@prisma/client';
import { IsEnum, IsUUID, ValidateIf } from 'class-validator';

import { CorrectionFieldsDTO } from './request-attendance-correction.dto';

/** A correction an owner or admin applies directly; it is stored already approved. */
export class CreateAdminCorrectionDTO extends CorrectionFieldsDTO {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose the employee to correct.' })
  employeeId!: string;

  @ApiProperty({ enum: AttendanceCorrectionKind })
  @IsEnum(AttendanceCorrectionKind, { message: 'Choose to add a punch, void a punch, or change "Working for".' })
  kind!: AttendanceCorrectionKind;

  /** VOID_PUNCH: the punch to void. */
  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((dto: CreateAdminCorrectionDTO) => dto.kind === AttendanceCorrectionKind.VOID_PUNCH)
  @IsUUID('all', { message: 'Choose the punch to void.' })
  targetEventId?: string;
}
