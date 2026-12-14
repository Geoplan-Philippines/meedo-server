import { ApiPropertyOptional } from '@nestjs/swagger';
import { AttendanceCorrectionStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';

import { PaginationQueryDTO } from 'src/common/dto/pagination-query.dto';

export class GetAttendanceCorrectionsQueryDTO extends PaginationQueryDTO {
  @ApiPropertyOptional({ enum: AttendanceCorrectionStatus })
  @IsOptional()
  @IsEnum(AttendanceCorrectionStatus)
  status?: AttendanceCorrectionStatus;

  /** Owners and admins only: narrow to one employee. */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  employeeId?: string;
}
