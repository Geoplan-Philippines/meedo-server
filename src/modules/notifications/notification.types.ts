export const NOTIFICATION_TYPES = {
  projectMemberAdded: 'project_member_added',
  projectMemberRemoved: 'project_member_removed',
  ticketAssigned: 'ticket_assigned',
  ticketStatusChanged: 'ticket_status_changed',
  ticketComment: 'ticket_comment',
  ticketMention: 'ticket_mention',
  externalTicketCreated: 'external_ticket_created',
  externalTicketReplied: 'external_ticket_replied',
  externalTicketReopened: 'external_ticket_reopened',
  projectArchived: 'project_archived',
  timesheetSubmitted: 'timesheet_submitted',
  timesheetApproved: 'timesheet_approved',
  timesheetRejected: 'timesheet_rejected',
  timesheetEditedByAdmin: 'timesheet_edited_by_admin',
  attendanceCorrectionRequested: 'attendance_correction_requested',
  attendanceCorrectionApproved: 'attendance_correction_approved',
  attendanceCorrectionRejected: 'attendance_correction_rejected',
} as const;
export type NotificationType = typeof NOTIFICATION_TYPES[keyof typeof NOTIFICATION_TYPES];
/** What a client can do to their own ticket from the public pages. */
export type ExternalTicketNotificationType =
  | typeof NOTIFICATION_TYPES.externalTicketCreated
  | typeof NOTIFICATION_TYPES.externalTicketReplied
  | typeof NOTIFICATION_TYPES.externalTicketReopened;
export interface CreateNotification {
  organizationId: string;
  recipientUserId: string;
  actorUserId?: string;
  type: NotificationType;
  title: string;
  body: string;
  link: string;
  entityType: string;
  entityId: string;
}
