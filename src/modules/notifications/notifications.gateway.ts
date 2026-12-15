import { Logger } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import { DefaultEventsMap, Namespace, Socket } from 'socket.io';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '../../core/auth/auth';
import { env } from '../../core/config/env.config';
import {
  ORGANIZATION_SUSPENDED_MESSAGE,
  OrganizationStatusService,
  OrganizationSuspendedError,
} from '../../core/organization-status/organization-status.service';
import { NotificationEvents, notificationRoom, organizationRoom } from './notification-events';
import { NotificationsService } from './notifications.service';

export type NotificationSocketData = { userId?: string; organizationId?: string };
export type NotificationSocket = Socket<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, NotificationSocketData>;
const allowedOrigins = env.CORS_ALLOWED_ORIGINS.filter(origin => origin !== '*');

@WebSocketGateway({ namespace: '/notifications', transports: ['websocket'], cors: { origin: allowedOrigins, credentials: true } })
export class NotificationsGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(NotificationsGateway.name);
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly events: NotificationEvents,
    private readonly organizationStatus: OrganizationStatusService,
  ) {}

  afterInit(server: Namespace<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, NotificationSocketData>) {
    this.events.server = server;
    server.use((socket, next) => {
      void this.authenticate(socket).then(
        () => next(),
        (error: unknown) =>
          next(new Error(error instanceof OrganizationSuspendedError ? ORGANIZATION_SUSPENDED_MESSAGE : 'Unauthorized')),
      );
    });
  }

  async authenticate(socket: NotificationSocket) {
    const origin = socket.handshake.headers.origin;
    if (!origin || !allowedOrigins.includes(origin)) throw new Error('Origin not allowed');
    const session = await auth.api.getSession({ headers: fromNodeHeaders(socket.handshake.headers) });
    if (!session?.user?.id) throw new Error('Unauthorized');
    const organizationId = session.session.activeOrganizationId ?? undefined;
    if (organizationId && (await this.organizationStatus.isSuspended(organizationId))) {
      throw new OrganizationSuspendedError();
    }
    socket.data.userId = session.user.id;
    socket.data.organizationId = organizationId;
  }

  async handleConnection(socket: NotificationSocket) {
    const userId = socket.data.userId;
    if (!userId) { socket.disconnect(true); return; }
    try {
      await socket.join(notificationRoom(userId));
      // Org-wide events reach only the organization this session had active when it connected;
      // the client reconnects when the user switches organizations.
      if (socket.data.organizationId) await socket.join(organizationRoom(socket.data.organizationId));
      socket.emit('notification:unread-count', { count: await this.notificationsService.unreadCount(userId) });
    } catch { this.logger.warn('Notification socket initialization failed.'); socket.disconnect(true); }
  }
}
