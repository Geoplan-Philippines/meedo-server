jest.mock('../../core/auth/auth', () => ({ auth: { api: { getSession: jest.fn() } } }));
jest.mock('better-auth/node', () => ({ fromNodeHeaders: (headers: Record<string, string>) => new Headers(headers) }));

import { Namespace } from 'socket.io';
import { auth } from '../../core/auth/auth';
import { env } from '../../core/config/env.config';
import { OrganizationStatusService } from '../../core/organization-status/organization-status.service';
import { NotificationEvents, notificationRoom, organizationRoom } from './notification-events';
import { NotificationsGateway, NotificationSocket } from './notifications.gateway';
import { NotificationsService } from './notifications.service';

describe('NotificationsGateway authentication and private user rooms', () => {
  const sessions = jest.mocked(auth.api.getSession);
  const exampleUser = (id: string) => ({ id, name: 'Example User', email: `${id}@example.test`, emailVerified: true, image: null, createdAt: new Date(), updatedAt: new Date() });
  const exampleSession = (id: string, activeOrganizationId?: string) => ({ user: exampleUser(id), session: { id: `session-${id}`, userId: id, token: `token-${id}`, activeOrganizationId, createdAt: new Date(), updatedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) } });
  const service = { unreadCount: jest.fn().mockResolvedValue(1) };
  const organizationStatus = { isSuspended: jest.fn() };
  let middleware: (client: unknown, next: (error?: Error) => void) => void;
  const flushPromises = () => new Promise<void>((resolve) => setImmediate(resolve));
  let events: NotificationEvents; let gateway: NotificationsGateway;
  const sockets = new Map<string, { emit: jest.Mock; rooms: Set<string> }>();
  const socket = (id: string, origin = env.CORS_ALLOWED_ORIGINS[0]) => {
    const client = { data: {} as Record<string, unknown>, handshake: { headers: { origin, cookie: id } }, emit: jest.fn(), disconnect: jest.fn(), join: jest.fn((room: string) => {
      const entry = sockets.get(id) ?? { emit: client.emit, rooms: new Set<string>() };
      entry.rooms.add(room); sockets.set(id, entry); return Promise.resolve();
    }) };
    return client;
  };
  beforeEach(() => {
    sessions.mockReset(); sockets.clear(); events = new NotificationEvents();
    organizationStatus.isSuspended.mockReset().mockImplementation((id: string) => Promise.resolve(id === 'suspended-org'));
    gateway = new NotificationsGateway(service as unknown as NotificationsService, events, organizationStatus as unknown as OrganizationStatusService);
    gateway.afterInit({ use: jest.fn((fn: typeof middleware) => { middleware = fn; }), to: (room: string) => ({ emit: (event: string, payload: unknown) => { for (const client of sockets.values()) if (client.rooms.has(room)) client.emit(event, payload); } }) } as unknown as Parameters<NotificationsGateway['afterInit']>[0]);
  });
  it('rejects unauthenticated connections and disallowed origins', async () => {
    sessions.mockResolvedValue(null);
    await expect(gateway.authenticate(socket('none') as unknown as NotificationSocket)).rejects.toThrow('Unauthorized');
    await expect(gateway.authenticate(socket('none', 'https://example.test') as unknown as NotificationSocket)).rejects.toThrow('Origin not allowed');
    const client = socket('none'); await gateway.handleConnection(client as unknown as NotificationSocket); expect(client.disconnect).toHaveBeenCalledWith(true); expect(client.join).not.toHaveBeenCalled();
  });
  it('uses the cookie session identity, ignores requested rooms, and sends the initial count', async () => {
    sessions.mockResolvedValue(exampleSession('example-a')); const client = socket('a');
    client.data.room = 'user:example-b'; await gateway.authenticate(client as unknown as NotificationSocket); await gateway.handleConnection(client as unknown as NotificationSocket);
    expect(client.join).toHaveBeenCalledWith(notificationRoom('example-a'));
    expect(client.emit).toHaveBeenCalledWith('notification:unread-count', { count: 1 });
  });
  it('delivers a new item and mark-read/count events to both user tabs, never another user', async () => {
    const a1 = socket('a1'), a2 = socket('a2'), b = socket('b');
    for (const [client, userId] of [[a1, 'example-a'], [a2, 'example-a'], [b, 'example-b']] as const) {
      sessions.mockResolvedValue(exampleSession(userId)); await gateway.authenticate(client as unknown as NotificationSocket); await gateway.handleConnection(client as unknown as NotificationSocket); client.emit.mockClear();
    }
    for (const event of ['notification:new', 'notification:read', 'notification:unread-count']) events.emit('example-a', event, { id: 'example-notification', count: 0 });
    expect(a1.emit).toHaveBeenCalledTimes(3); expect(a2.emit).toHaveBeenCalledTimes(3); expect(b.emit).not.toHaveBeenCalled();
  });
  it('joins the active organization room and sends org-wide events only to that organization', async () => {
    const inOrg = socket('in-org'), sameOrgOtherUser = socket('same-org'), otherOrg = socket('other-org'), noOrg = socket('no-org');
    for (const [client, userId, organizationId] of [[inOrg, 'example-a', 'org-1'], [sameOrgOtherUser, 'example-b', 'org-1'], [otherOrg, 'example-c', 'org-2'], [noOrg, 'example-d', undefined]] as const) {
      sessions.mockResolvedValue(exampleSession(userId, organizationId)); await gateway.authenticate(client as unknown as NotificationSocket); await gateway.handleConnection(client as unknown as NotificationSocket); client.emit.mockClear();
    }
    expect(inOrg.join).toHaveBeenCalledWith(organizationRoom('org-1'));
    expect(noOrg.join).toHaveBeenCalledTimes(1);
    events.emitToOrganization('org-1', 'ticket-category:created', { id: 'example-category' });
    expect(inOrg.emit).toHaveBeenCalledWith('ticket-category:created', { id: 'example-category' });
    expect(sameOrgOtherUser.emit).toHaveBeenCalledWith('ticket-category:created', { id: 'example-category' });
    expect(otherOrg.emit).not.toHaveBeenCalled(); expect(noOrg.emit).not.toHaveBeenCalled();
  });
  it('contains organization broadcast failures', () => {
    events.server = { to: () => { throw new Error('Invented emit failure'); } } as unknown as Namespace;
    expect(() => events.emitToOrganization('org-1', 'ticket-category:deleted', { id: 'x' })).not.toThrow();
  });
  it('refuses a connection whose active organization is suspended, with the reason', async () => {
    sessions.mockResolvedValue(exampleSession('example-a', 'suspended-org'));
    await expect(gateway.authenticate(socket('a') as unknown as NotificationSocket)).rejects.toThrow('This organization is suspended');
    const next = jest.fn(); middleware(socket('a'), next); await flushPromises();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'This organization is suspended' }));
    sessions.mockResolvedValue(null); const unauthenticated = jest.fn(); middleware(socket('none'), unauthenticated); await flushPromises();
    expect(unauthenticated).toHaveBeenCalledWith(expect.objectContaining({ message: 'Unauthorized' }));
  });
  it('accepts a connection for an active organization and remembers it', async () => {
    sessions.mockResolvedValue(exampleSession('example-a', 'active-org')); const client = socket('a');
    await gateway.authenticate(client as unknown as NotificationSocket);
    expect(client.data).toEqual({ userId: 'example-a', organizationId: 'active-org' });
    expect(organizationStatus.isSuspended).toHaveBeenCalledWith('active-org');
  });
  it('disconnects only the sockets of a suspended organization', () => {
    const inOrg = { data: { organizationId: 'org-1' }, disconnect: jest.fn() }, other = { data: { organizationId: 'org-2' }, disconnect: jest.fn() };
    events.server = { sockets: new Map([['s1', inOrg], ['s2', other]]) } as unknown as Namespace;
    events.disconnectOrganization('org-1');
    expect(inOrg.disconnect).toHaveBeenCalledWith(true); expect(other.disconnect).not.toHaveBeenCalled();
  });
  it('contains socket delivery failures at the broker boundary', () => {
    events.server = { to: () => { throw new Error('Invented emit failure'); } } as unknown as Namespace;
    expect(() => events.emit('example-a', 'notification:new', {})).not.toThrow();
  });
});
