import { PartialType } from '@nestjs/mapped-types';

import { CreateClientIntakeLinkDTO } from './create-client-intake-link.dto';

/** Absent fields stay as they are. null clears `projectId`, `defaultTeamId` and `defaultStatusId`. */
export class UpdateClientIntakeLinkDTO extends PartialType(CreateClientIntakeLinkDTO, { skipNullProperties: false }) {}
