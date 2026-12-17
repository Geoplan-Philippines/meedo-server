import { corsOptionsFor } from './cors.config';

describe('corsOptionsFor', () => {
  it.each(['/api/v1/public/support/token', '/api/v1/public/track/token/replies', '/api/v1/public/org/leads'])(
    'lets any site read and post to %s without cookies',
    (originalUrl) => {
      expect(corsOptionsFor({ originalUrl })).toMatchObject({
        origin: '*',
        methods: ['GET', 'POST', 'OPTIONS'],
        credentials: false,
      });
    },
  );

  it('keeps every other route on the allowed origins with credentials', () => {
    const options = corsOptionsFor({ originalUrl: '/api/v1/tickets' });
    expect(options.origin).not.toBe('*');
    expect(options.credentials).toBe(true);
  });
});
