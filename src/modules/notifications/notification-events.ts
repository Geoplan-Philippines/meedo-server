import { Injectable, Logger } from '@nestjs/common';
import { Namespace } from 'socket.io';

export const notificationRoom = (userId: string) => `user:${userId}`;
/** Every socket whose session has this organization active; for org-wide changes such as ticket categories. */
export const organizationRoom = (organizationId: string) => `org:${organizationId}`;

@Injectable()
export class NotificationEvents {
  server?: Namespace;
  private readonly logger = new Logger(NotificationEvents.name);
  emit(userId: string, event: string, payload: unknown): void {
    try { this.server?.to(notificationRoom(userId)).emit(event, payload); }
    catch { this.logger.warn('Notification socket emit failed.'); }
  }

  /** Broadcasts to every open tab in the organization. Failures are logged, never thrown. */
  emitToOrganization(organizationId: string, event: string, payload: unknown): void {
    try { this.server?.to(organizationRoom(organizationId)).emit(event, payload); }
    catch { this.logger.warn('Organization socket emit failed.'); }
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
