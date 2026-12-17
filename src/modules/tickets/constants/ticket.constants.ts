import { Prisma, TicketActivityType, TicketPriority, TicketStatusCategory } from "@prisma/client";
import type { TicketSla } from "../../sla/sla-state";

/** A ticket response with its SLA state, calculated on read; null when no policy applies. */
export type WithSla<T> = T & { sla: TicketSla | null };

/** A ticket as the API returns it. `trackingUrl` is null on internal tickets and on revoked links. */
export type TicketResponse<T> = WithSla<T> & { trackingUrl: string | null };

export const TICKET_NUMBER_MIN = 100000;
export const TICKET_NUMBER_MAX = 999999;
export const MAX_TICKET_NUMBER_RETRIES = 5;

export const TICKET_TITLE_MAX_LENGTH = 200;
export const TICKET_DESCRIPTION_MAX_LENGTH = 5000;
export const TICKET_COMMENT_MAX_LENGTH = 5000;
export const REQUESTER_NAME_MAX_LENGTH = 150;
export const REQUESTER_EMAIL_MAX_LENGTH = 255;

/** Shared shape for exposing a related user on tickets/comments/activity. */
export const TICKET_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  image: true,
} satisfies Prisma.UserSelect;

export const TICKET_INCLUDE = {
  ticketStatus: true,
  category: true,
  project: {
    // Display context only. Ticket access never grants project-detail access.
    select: {
      id: true,
      displayName: true,
      quoteSubject: true,
      workOrderNumber: true,
      customerName: true,
      isArchived: true,
      client: { select: { customerName: true, displayName: true } },
    },
  },
  // The project's client when the project has one (kept in step), else the client picked directly.
  client: { select: { id: true, customerName: true, displayName: true } },
  team: true,
  assignees: {
    include: {
      member: {
        include: { user: { select: TICKET_USER_SELECT } },
      },
    },
  },
} satisfies Prisma.TicketsInclude;

export type TicketWithRelations = Prisma.TicketsGetPayload<{ include: typeof TICKET_INCLUDE }>;

/** Lightweight summary of a linked ticket, embedded on the detail response. */
export const TICKET_RELATION_SELECT = {
  id: true,
  ticketNumber: true,
  title: true,
  ticketStatus: { select: { id: true, name: true, color: true } },
} satisfies Prisma.TicketsSelect;

export type TicketRelationSummary = Prisma.TicketsGetPayload<{ select: typeof TICKET_RELATION_SELECT }>;

/** Detail view also loads linked tickets (the list/facets endpoints don't need them). */
export const TICKET_DETAIL_INCLUDE = {
  ...TICKET_INCLUDE,
  relatedTickets: {
    orderBy: { createdAt: 'asc' },
    include: { relatedTicket: { select: TICKET_RELATION_SELECT } },
  },
} satisfies Prisma.TicketsInclude;

export type TicketWithDetailRelations = Prisma.TicketsGetPayload<{ include: typeof TICKET_DETAIL_INCLUDE }>;

/** Client-facing detail shape: the join rows are flattened to plain ticket summaries
 *  so `relatedTickets` reads as an array of tickets, not link records. */
export type TicketDetail = Omit<TicketWithDetailRelations, 'relatedTickets'> & {
  relatedTickets: TicketRelationSummary[];
};

export function serializeTicketDetail(ticket: TicketWithDetailRelations): TicketDetail {
  const { relatedTickets, ...rest } = ticket;
  return { ...rest, relatedTickets: relatedTickets.map((relation) => relation.relatedTicket) };
}

/** People mentioned in a comment, with their current names (the body only keeps a fallback label). */
export const COMMENT_MENTIONS_INCLUDE = {
  select: { userId: true, user: { select: TICKET_USER_SELECT } },
  orderBy: { createdAt: 'asc' },
} satisfies Prisma.TicketComment$mentionsArgs;

export const COMMENT_INCLUDE = {
  author: {
    include: { user: { select: TICKET_USER_SELECT } },
  },
  mentions: COMMENT_MENTIONS_INCLUDE,
} satisfies Prisma.TicketCommentInclude;

export type CommentWithAuthor = Prisma.TicketCommentGetPayload<{ include: typeof COMMENT_INCLUDE }>;

/** Thread view: top-level comments with one level of nested replies. */
export const COMMENT_THREAD_INCLUDE = {
  author: {
    include: { user: { select: TICKET_USER_SELECT } },
  },
  mentions: COMMENT_MENTIONS_INCLUDE,
  replies: {
    include: { author: { include: { user: { select: TICKET_USER_SELECT } } }, mentions: COMMENT_MENTIONS_INCLUDE },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.TicketCommentInclude;

export type CommentWithReplies = Prisma.TicketCommentGetPayload<{ include: typeof COMMENT_THREAD_INCLUDE }>;

export const ACTIVITY_INCLUDE = {
  actor: {
    include: { user: { select: TICKET_USER_SELECT } },
  },
} satisfies Prisma.TicketActivityInclude;

export type ActivityWithActor = Prisma.TicketActivityGetPayload<{ include: typeof ACTIVITY_INCLUDE }>;

/** The comment a COMMENTED or CLIENT_REPLIED entry points at, so the feed can show its text and mentions. */
export const ACTIVITY_COMMENT_SELECT = {
  id: true,
  body: true,
  visibility: true,
  mentions: COMMENT_MENTIONS_INCLUDE,
} satisfies Prisma.TicketCommentSelect;

export type ActivityComment = Prisma.TicketCommentGetPayload<{ select: typeof ACTIVITY_COMMENT_SELECT }>;

/** Activity entries that point at a comment through `meta.commentId`. */
export const COMMENT_ACTIVITY_TYPES: readonly TicketActivityType[] = [
  TicketActivityType.COMMENTED,
  TicketActivityType.CLIENT_REPLIED,
];

/** An activity entry; COMMENTED and CLIENT_REPLIED entries carry their comment, or null once it is gone. */
export type ActivityFeedItem = ActivityWithActor & { comment?: ActivityComment | null };

export const TICKET_SORTABLE_FIELDS = ['title', 'priority', 'dueDate', 'createdAt', 'ticketNumber', 'board'] as const;
export type TicketSortField = (typeof TICKET_SORTABLE_FIELDS)[number];

export interface TicketStats {
  total: number;
  urgent: number;
  high: number;
  overdue: number;
}

/** High-level ticket states shown as tabs in the ticket list. */
export const TICKET_VIEWS = ['open', 'closed', 'all'] as const;
export type TicketView = (typeof TICKET_VIEWS)[number];

/**
 * Which status lifecycle categories each board view includes. `all` applies no
 * category filter (it is intentionally absent here). Centralized so clients
 * never hardcode what "Open" or "Closed" mean. The server owns the mapping.
 */
export const TICKET_VIEW_CATEGORIES: Record<Exclude<TicketView, 'all'>, TicketStatusCategory[]> = {
  open: [TicketStatusCategory.BACKLOG, TicketStatusCategory.UNSTARTED, TicketStatusCategory.STARTED],
  closed: [TicketStatusCategory.COMPLETED, TicketStatusCategory.CANCELED],
};

/** Faceted counts powering the view tabs and the filter menu badges. */
export interface TicketFacets {
  noStatusCount: number;
  views: Record<TicketView, number>;
  statuses: { ticketStatusId: string; count: number }[];
  priorities: { priority: TicketPriority; count: number }[];
}
