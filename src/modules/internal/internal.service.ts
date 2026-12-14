import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { OrganizationStatus, Prisma } from '@prisma/client';

import { auth } from '../../core/auth/auth';
import { PrismaService } from '../../core/database/prisma.service';
import { PaginatedResponse } from '../../common/responses/paginated-api.response';
import { containsInsensitive, pageArgs, toPage } from '../../common/utils/pagination.util';
import { NotificationEvents } from '../notifications/notification-events';
import { authApiErrorCode, toHttpException } from './auth-api-error';
import { createCredentialUser, USER_SUMMARY_SELECT, type UserSummary } from './credential-user';
import type { PlatformActor } from './current-platform-actor.decorator';
import { AddOrganizationUserDTO } from './dto/add-organization-user.dto';
import { CreateOrganizationDTO } from './dto/create-organization.dto';
import { GetOrganizationsQueryDTO } from './dto/get-organizations-query.dto';
import { OrganizationPersonDTO } from './dto/organization-person.dto';
import { slugifyOrganizationName } from './organization-slug';
import { PlatformAuditService } from './platform-audit.service';
import { PLATFORM_PASSWORD_MIN_LENGTH, PlatformAuditAction, type OrganizationRole } from './platform.constants';

const OWNER_ROLE = 'owner';
const DEFAULT_MEMBER_ROLE: OrganizationRole = 'member';

/** The first owner by join date; organizations normally have exactly one. */
const FIRST_OWNER = {
  where: { role: OWNER_ROLE },
  orderBy: { createdAt: 'asc' },
  take: 1,
} satisfies Prisma.Organization$membersArgs;

const ORGANIZATION_LIST_SELECT = {
  id: true,
  name: true,
  slug: true,
  status: true,
  createdAt: true,
  _count: { select: { members: true } },
  members: { ...FIRST_OWNER, select: { user: { select: { email: true } } } },
} satisfies Prisma.OrganizationSelect;

const ORGANIZATION_DETAIL_SELECT = {
  id: true,
  name: true,
  slug: true,
  status: true,
  suspendedAt: true,
  suspendedReason: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { members: true } },
  members: { ...FIRST_OWNER, select: { user: { select: USER_SUMMARY_SELECT } } },
  teams: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, createdAt: true, _count: { select: { teamMembers: true } } },
  },
} satisfies Prisma.OrganizationSelect;

const ORGANIZATION_STATUS_SELECT = {
  id: true,
  name: true,
  slug: true,
  status: true,
  suspendedAt: true,
  suspendedReason: true,
} satisfies Prisma.OrganizationSelect;

export interface OrganizationListItem {
  id: string;
  name: string;
  slug: string;
  status: OrganizationStatus;
  memberCount: number;
  ownerEmail: string | null;
  createdAt: Date;
}

export interface OrganizationDetail {
  id: string;
  name: string;
  slug: string;
  status: OrganizationStatus;
  suspendedAt: Date | null;
  suspendedReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  memberCount: number;
  owner: UserSummary | null;
  teams: { id: string; name: string; memberCount: number; createdAt: Date }[];
}

export type OrganizationStatusView = Prisma.OrganizationGetPayload<{ select: typeof ORGANIZATION_STATUS_SELECT }>;

export interface AddedOrganizationUser {
  organizationId: string;
  user: UserSummary;
  member: { id: string; role: string; createdAt: Date };
  teamId: string | null;
  /** False when the email already had a user; the request's name and password were then not used. */
  userCreated: boolean;
}

interface ResolvedPerson {
  user: UserSummary;
  isNewUser: boolean;
}

@Injectable()
export class InternalService {
  private readonly logger = new Logger(InternalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly platformAudit: PlatformAuditService,
    private readonly notificationEvents: NotificationEvents,
  ) {}

  /**
   * Creates the owner first (or reuses an existing user with that email), then
   * the organization through better-auth so its organization hooks seed the
   * ticket statuses, CRM system fields and default team. If better-auth fails,
   * the half-made organization and a newly created owner are removed.
   */
  async createOrganization(
    body: CreateOrganizationDTO,
    actor: PlatformActor,
  ): Promise<OrganizationDetail & { ownerCreated: boolean }> {
    const slug = body.slug ?? slugifyOrganizationName(body.name);
    if (!slug) {
      throw new BadRequestException('The name has no letters or digits to build a slug from. Send a slug.');
    }
    await this.assertSlugAvailable(slug);

    const existingOwner = await this.findUserByEmail(body.owner.email);
    const { user: owner, isNewUser } = existingOwner
      ? { user: existingOwner, isNewUser: false }
      : await this.createUserFromPerson(body.owner);

    const startedAt = new Date();
    let organizationId: string;
    try {
      const organization = await auth.api.createOrganization({
        body: { name: body.name, slug, userId: owner.id },
      });
      if (!organization) throw new InternalServerErrorException('The organization was not created. Try again.');
      organizationId = organization.id;
    } catch (error) {
      await this.rollBackOrganizationCreate(slug, startedAt, isNewUser ? owner.id : null, error);
      throw toHttpException(error);
    }

    await this.platformAudit.recordPlatformAction({
      action: PlatformAuditAction.ORGANIZATION_CREATED,
      actor,
      targetOrganizationId: organizationId,
      targetUserId: owner.id,
      metadata: { name: body.name, slug, ownerEmail: owner.email, ownerCreated: isNewUser },
    });

    return { ...(await this.getOrganization(organizationId)), ownerCreated: isNewUser };
  }

  /** One page of organizations, newest first unless sortOrder=asc; search matches name or slug. */
  async getAllOrganizations(query: GetOrganizationsQueryDTO): Promise<PaginatedResponse<OrganizationListItem>> {
    const where: Prisma.OrganizationWhereInput = query.search
      ? { OR: [{ name: containsInsensitive(query.search) }, { slug: containsInsensitive(query.search) }] }
      : {};
    const [organizations, total] = await Promise.all([
      this.prisma.organization.findMany({
        where,
        select: ORGANIZATION_LIST_SELECT,
        orderBy: [{ createdAt: query.sortOrder ?? 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.organization.count({ where }),
    ]);
    return toPage(
      organizations.map(({ _count, members, ...organization }) => ({
        ...organization,
        memberCount: _count.members,
        ownerEmail: members[0]?.user.email ?? null,
      })),
      total,
      query,
    );
  }

  async getOrganization(organizationId: string): Promise<OrganizationDetail> {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: ORGANIZATION_DETAIL_SELECT,
    });
    if (!organization) throw new NotFoundException('Organization not found.');

    const { _count, members, teams, ...details } = organization;
    return {
      ...details,
      memberCount: _count.members,
      owner: members[0]?.user ?? null,
      teams: teams.map(({ _count: teamCount, ...team }) => ({ ...team, memberCount: teamCount.teamMembers })),
    };
  }

  /**
   * Adds a member directly, no invitation. An existing user with the email gets a
   * membership; otherwise a user with an email-and-password account is created.
   */
  async addOrganizationUser(
    organizationId: string,
    body: AddOrganizationUserDTO,
    actor: PlatformActor,
  ): Promise<AddedOrganizationUser> {
    const organization = await this.findOrganizationOrThrow(organizationId);
    if (body.teamId) await this.assertTeamInOrganization(body.teamId, organizationId);

    const existingUser = await this.findUserByEmail(body.email);
    if (existingUser) await this.assertNotMember(organization, existingUser);
    const { user, isNewUser } = existingUser
      ? { user: existingUser, isNewUser: false }
      : await this.createUserFromPerson(body);

    const role = body.role ?? DEFAULT_MEMBER_ROLE;
    try {
      await auth.api.addMember({
        body: { userId: user.id, organizationId, role, ...(body.teamId ? { teamId: body.teamId } : {}) },
      });
    } catch (error) {
      if (isNewUser) await this.deleteUserQuietly(user.id);
      throw toHttpException(error);
    }

    const member = await this.prisma.member.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId, userId: user.id } },
      select: { id: true, role: true, createdAt: true },
    });
    await this.platformAudit.recordPlatformAction({
      action: PlatformAuditAction.ORGANIZATION_USER_ADDED,
      actor,
      targetOrganizationId: organizationId,
      targetUserId: user.id,
      metadata: { email: user.email, role, teamId: body.teamId ?? null, userCreated: isNewUser },
    });

    return { organizationId, user, member, teamId: body.teamId ?? null, userCreated: isNewUser };
  }

  /** Blocks the organization's org-scoped API and websocket use. Deletes nothing. */
  async suspendOrganization(organizationId: string, reason: string, actor: PlatformActor): Promise<OrganizationStatusView> {
    await this.findOrganizationOrThrow(organizationId);
    const organization = await this.prisma.$transaction(async (tx) => {
      // Conditional update: two suspends at once cannot both succeed and double-log.
      const { count } = await tx.organization.updateMany({
        where: { id: organizationId, status: OrganizationStatus.ACTIVE },
        data: { status: OrganizationStatus.SUSPENDED, suspendedAt: new Date(), suspendedReason: reason },
      });
      if (count === 0) throw new ConflictException('This organization is already suspended.');
      await this.platformAudit.recordPlatformAction(
        {
          action: PlatformAuditAction.ORGANIZATION_SUSPENDED,
          actor,
          targetOrganizationId: organizationId,
          metadata: { reason },
        },
        tx,
      );
      return tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: ORGANIZATION_STATUS_SELECT });
    });
    this.notificationEvents.disconnectOrganization(organizationId);
    return organization;
  }

  async reactivateOrganization(organizationId: string, actor: PlatformActor): Promise<OrganizationStatusView> {
    const current = await this.findOrganizationOrThrow(organizationId);
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.organization.updateMany({
        where: { id: organizationId, status: OrganizationStatus.SUSPENDED },
        data: { status: OrganizationStatus.ACTIVE, suspendedAt: null, suspendedReason: null },
      });
      if (count === 0) throw new ConflictException('This organization is not suspended.');
      await this.platformAudit.recordPlatformAction(
        {
          action: PlatformAuditAction.ORGANIZATION_REACTIVATED,
          actor,
          targetOrganizationId: organizationId,
          metadata: { suspendedAt: current.suspendedAt?.toISOString() ?? null, suspendedReason: current.suspendedReason },
        },
        tx,
      );
      return tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: ORGANIZATION_STATUS_SELECT });
    });
  }

  private async findOrganizationOrThrow(organizationId: string): Promise<OrganizationStatusView> {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: ORGANIZATION_STATUS_SELECT,
    });
    if (!organization) throw new NotFoundException('Organization not found.');
    return organization;
  }

  private async assertSlugAvailable(slug: string): Promise<void> {
    const taken = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    if (taken) throw new ConflictException(`An organization with the slug "${slug}" already exists.`);
  }

  private async assertTeamInOrganization(teamId: string, organizationId: string): Promise<void> {
    const team = await this.prisma.team.findFirst({ where: { id: teamId, organizationId }, select: { id: true } });
    if (!team) throw new BadRequestException('That team does not belong to this organization.');
  }

  private async assertNotMember(organization: OrganizationStatusView, user: UserSummary): Promise<void> {
    const member = await this.prisma.member.findUnique({
      where: { organizationId_userId: { organizationId: organization.id, userId: user.id } },
      select: { id: true },
    });
    if (member) throw new ConflictException(`${user.email} is already a member of ${organization.name}.`);
  }

  private findUserByEmail(email: string): Promise<UserSummary | null> {
    return this.prisma.user.findUnique({ where: { email }, select: USER_SUMMARY_SELECT });
  }

  /** New user with a credential account, hashed by better-auth's own password hasher. */
  private async createUserFromPerson(person: OrganizationPersonDTO): Promise<ResolvedPerson> {
    if (!person.name || !person.password) {
      throw new BadRequestException(
        `${person.email} has no Meedo account yet. Send a name and a password of at least ${PLATFORM_PASSWORD_MIN_LENGTH} characters to create one.`,
      );
    }
    const { name, password } = person;
    const passwordHash = await (await auth.$context).password.hash(password);
    const user = await this.prisma.$transaction((tx) =>
      createCredentialUser(tx, { name, email: person.email, passwordHash }),
    );
    return { user, isNewUser: true };
  }

  /**
   * Undo after better-auth failed to create the organization. A taken slug means
   * the organization belongs to another request, so it is left alone; otherwise
   * any organization with this slug created since `startedAt` is this call's.
   * Cleanup failures are logged, never thrown over the original error.
   */
  private async rollBackOrganizationCreate(
    slug: string,
    startedAt: Date,
    createdOwnerId: string | null,
    cause: unknown,
  ): Promise<void> {
    const slugTaken =
      authApiErrorCode(cause) === 'ORGANIZATION_ALREADY_EXISTS' ||
      (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002');
    try {
      if (!slugTaken) {
        await this.prisma.organization.deleteMany({ where: { slug, createdAt: { gte: startedAt } } });
      }
    } catch (cleanupError) {
      this.logger.error(
        `Could not remove the partly created organization "${slug}"`,
        cleanupError instanceof Error ? cleanupError.stack : String(cleanupError),
      );
    }
    if (createdOwnerId) await this.deleteUserQuietly(createdOwnerId);
  }

  private async deleteUserQuietly(userId: string): Promise<void> {
    try {
      await this.prisma.user.deleteMany({ where: { id: userId } });
    } catch (cleanupError) {
      this.logger.error(
        `Could not remove user ${userId} after a failed platform action`,
        cleanupError instanceof Error ? cleanupError.stack : String(cleanupError),
      );
    }
  }
}
