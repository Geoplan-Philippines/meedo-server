import { legacyStableId, stableId } from '../../../prisma/seed-id';

describe('deterministic seed IDs', () => {
  it('reproduces the invalid legacy client ID for targeted migration', () => {
    expect(legacyStableId('client:geoplan-demo-operations'))
      .toBe('b1044b60-aa2f-2888-228c-ec956630fd64');
  });

  it('emits deterministic UUIDs with version and variant bits', () => {
    const id = stableId('client:geoplan-demo-operations');
    expect(id).toBe('7c624ded-20b7-5eaa-95fc-8aece8921982');
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(stableId('client:geoplan-demo-operations')).toBe(id);
    expect(stableId('project:System Developer')).not.toBe(id);
  });
});
