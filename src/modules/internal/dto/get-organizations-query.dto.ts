import { ListQueryDTO } from '../../../common/dto/list-query.dto';

/** page, limit, search (name or slug) and sortOrder (by creation time, newest first by default). */
export class GetOrganizationsQueryDTO extends ListQueryDTO {}
