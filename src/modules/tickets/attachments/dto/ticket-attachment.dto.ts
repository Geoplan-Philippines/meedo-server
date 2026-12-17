import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsMimeType, IsNotEmpty, IsString, IsUrl, Max, MaxLength, Min } from 'class-validator';

import { toSingleLine } from '../../../../common/transforms/trim.transform';

const MAX_STORED_ATTACHMENT_BYTES = 15 * 1024 * 1024;

/** An uploaded file, sent back exactly as the attachment upload endpoint returned it. */
export class TicketAttachmentDTO {
  @ApiProperty({ description: 'The Cloudinary URL the upload endpoint returned.' })
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(1000)
  url!: string;

  @ApiProperty()
  @Transform(toSingleLine)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiProperty({ example: 'application/pdf' })
  @IsMimeType()
  @MaxLength(150)
  mimeType!: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(MAX_STORED_ATTACHMENT_BYTES)
  bytes!: number;

  @ApiProperty({ enum: ['image', 'raw', 'video'] })
  @IsIn(['image', 'raw', 'video'])
  resourceType!: string;
}
