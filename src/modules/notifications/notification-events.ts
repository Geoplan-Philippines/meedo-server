import { Injectable, Logger } from '@nestjs/common';
import { Namespace } from 'socket.io';

export const notificationRoom = (userId: string) => `user:${userId}`;

@Injectable()
export class NotificationEvents {
  server?: Namespace;
  private readonly logger = new Logger(NotificationEvents.name);
  emit(userId: string, event: string, payload: unknown): void {
    try { this.server?.to(notificationRoom(userId)).emit(event, payload); }
    catch { this.logger.warn('Notification socket emit failed.'); }
  }

  /** Closes open sockets whose session was in the organization, e.g. right after it is suspended. */
  disconnectOrganization(organizationId: string): void {
    try {
      for (const socket of this.server?.sockets.values() ?? []) {
        if ((socket.data as { organizationId?: string }).organizationId === organizationId) socket.disconnect(true);
      }
    } catch { this.logger.warn('Notification socket disconnect failed.'); }
  }
}
