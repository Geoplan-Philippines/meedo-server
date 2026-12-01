/** class-transformer helper: trims strings and leaves every other value for the validators to reject. */
export const trimString = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);
