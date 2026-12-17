import { MaxFileSizeValidator, ParseFilePipe } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

import { MAX_EXTERNAL_ATTACHMENT_BYTES } from '../attachments/ticket-attachment';

/** Stops reading an anonymous upload as soon as it passes the limit, instead of buffering all of it. */
export const PublicFileInterceptor = () =>
  FileInterceptor('file', { limits: { fileSize: MAX_EXTERNAL_ATTACHMENT_BYTES, files: 1 } });

export const publicFilePipe = () =>
  new ParseFilePipe({ validators: [new MaxFileSizeValidator({ maxSize: MAX_EXTERNAL_ATTACHMENT_BYTES })] });
