import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AdminService } from './admin.service';
import { MailService } from '../../core/mail/mail.service';
import { auth } from '../../core/auth/auth';

jest.mock('../../core/auth/auth', () => ({
  auth: {
    api: {
      signUpEmail: jest.fn(),
      addMember: jest.fn(),
      setPassword: jest.fn(),
    } as unknown,
  },
}));

jest.mock('better-auth/node', () => ({
  fromNodeHeaders: jest.fn((h) => h),
}));

// Resend is fully mocked — no real HTTP calls in tests.
jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({
    emails: { send: jest.fn().mockResolvedValue({ data: { id: 'email-id-1' }, error: null }) },
  })),
}));

const mockPrisma = {
  user: { delete: jest.fn(), update: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn() },
  team: { findFirst: jest.fn() },
  organization: { findUnique: jest.fn() },
  invitation: {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  account: { findFirst: jest.fn() },
};

jest.mock('../../core/database/prisma.client', () => ({
  get prisma() {
    return mockPrisma;
  },
}));

const mockEnv: {
  CLIENT_URL: string | undefined;
  APP_URL: string;
  RESEND_API_KEY: string | undefined;
  MAIL_FROM: string | undefined;
  RESEND_INVITE_TEMPLATE_ID: string | undefined;
} = {
  CLIENT_URL: 'http://localhost:4200',
  APP_URL: 'http://localhost:8000',
  RESEND_API_KEY: 're_test_key',
  MAIL_FROM: 'Meedo <no-reply@geoplanph.com>',
  RESEND_INVITE_TEMPLATE_ID: undefined,
};

jest.mock('../../core/config/env.config', () => ({
  // Live reference to mockEnv so in-place mutations are visible to the service.
  get env() {
    return mockEnv;
  },
}));

const mockUser = {
  id: '111222333',
  name: 'Clark Dalisay',
  email: 'cdalisay@example.com',
  emailVerified: false,
  image: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const mockMember = {
  id: 'member-uuid-1',
  organizationId: 'org-uuid-1',
  userId: 'user-uuid-1',
  role: 'member',
  createdAt: new Date(),
};

const mockInvitation = {
  id: 'invite-uuid-1',
  email: 'newuser@example.com',
  role: 'member',
  status: 'pending',
  expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  inviterId: 'admin-uuid-1',
  organizationId: 'org-uuid-1',
  teamId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const mockMailService = {
  sendInvitationEmail: jest.fn(),
};

// Helpers to avoid jest.mocked() which is unreliable in Bun's test runner.
const mockSignUpEmail = () => auth.api.signUpEmail as unknown as jest.Mock;
const mockAddMember = () => (auth.api as any).addMember as jest.Mock;

describe('AdminService', () => {
  let service: AdminService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: MailService, useValue: mockMailService },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
    jest.clearAllMocks();

    // Default mocks — mutate in place so the service's imported `env` reference stays valid
    mockEnv.CLIENT_URL = 'http://localhost:4200';
    mockEnv.APP_URL = 'http://localhost:8000';
    mockEnv.RESEND_API_KEY = 're_test_key';
    mockEnv.MAIL_FROM = 'Meedo <no-reply@geoplanph.com>';
    mockEnv.RESEND_INVITE_TEMPLATE_ID = undefined;
    mockPrisma.user.delete.mockResolvedValue(mockUser);
    mockPrisma.user.update.mockResolvedValue(mockUser);
    mockPrisma.user.findFirst.mockResolvedValue(null);
    mockPrisma.user.findUnique.mockResolvedValue({ name: 'Admin User' });
    mockPrisma.team.findFirst.mockResolvedValue({ id: 'team-uuid-1' });
    mockPrisma.organization.findUnique.mockResolvedValue({ name: 'Geoplan PH' });
    mockPrisma.invitation.create.mockResolvedValue(mockInvitation);
    mockPrisma.invitation.updateMany.mockResolvedValue({ count: 0 });
    mockPrisma.invitation.update.mockResolvedValue({ ...mockInvitation, status: 'canceled' });
    mockPrisma.invitation.findMany.mockResolvedValue([]);
    mockPrisma.invitation.findFirst.mockResolvedValue(null);
    mockPrisma.invitation.findUnique.mockResolvedValue(null);
    mockPrisma.account.findFirst.mockResolvedValue(null);
    mockMailService.sendInvitationEmail.mockResolvedValue({ sent: true });
  });

  describe('onboardMember', () => {
    const dto = {
      name: 'Juan Dela Cruz',
      email: 'juan@geoplan.ph',
      password: 'password123',
      employeeCode: 'EMP-001',
    };

    it('creates a user and adds them to the organization', async () => {
      mockSignUpEmail().mockResolvedValue({ token: 'example-token', user: mockUser });
      mockAddMember().mockResolvedValue(mockMember);

      const result = await service.onboardMember(dto, 'org-uuid-1');

      expect(auth.api.signUpEmail).toHaveBeenCalledWith({
        body: { name: dto.name, email: dto.email, password: dto.password },
      });
      expect((auth.api as any).addMember).toHaveBeenCalledWith({
        body: { userId: mockUser.id, role: 'member', organizationId: 'org-uuid-1', teamId: undefined },
      });
      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: mockUser.id },
        data: { employeeCode: 'EMP-001' },
      });
      expect(result).toEqual({
        user: { ...mockUser, employeeCode: 'EMP-001', biometricsId: null },
        member: mockMember,
      });
    });

    it('uses provided role when specified', async () => {
      mockSignUpEmail().mockResolvedValue({ token: 'example-token', user: mockUser });
      mockAddMember().mockResolvedValue(mockMember);

      await service.onboardMember({ ...dto, role: 'admin' }, 'org-uuid-1');

      expect(mockAddMember().mock.calls[0][0]).toMatchObject({ body: { role: 'admin' } });
    });

    it('defaults to member role when role is not provided', async () => {
      mockSignUpEmail().mockResolvedValue({ token: 'example-token', user: mockUser });
      mockAddMember().mockResolvedValue(mockMember);

      await service.onboardMember(dto, 'org-uuid-1');

      expect(mockAddMember().mock.calls[0][0]).toMatchObject({ body: { role: 'member' } });
    });

    it('passes teamId when provided', async () => {
      mockSignUpEmail().mockResolvedValue({ token: 'example-token', user: mockUser });
      mockAddMember().mockResolvedValue(mockMember);

      await service.onboardMember({ ...dto, teamId: 'team-uuid-1' }, 'org-uuid-1');

      expect(mockAddMember().mock.calls[0][0]).toMatchObject({ body: { teamId: 'team-uuid-1' } });
    });

    it('throws when signUpEmail fails', async () => {
      mockSignUpEmail().mockRejectedValue(new Error('Email already exists'));

      await expect(service.onboardMember(dto, 'org-uuid-1')).rejects.toThrow('Email already exists');
    });

    it('throws when addMember fails and removes the half-created user', async () => {
      mockSignUpEmail().mockResolvedValue({ token: 'example-token', user: mockUser });
      mockAddMember().mockRejectedValue(new Error('Failed to add member'));

      await expect(service.onboardMember(dto, 'org-uuid-1')).rejects.toThrow('Failed to add member');
      expect(mockPrisma.user.delete).toHaveBeenCalledWith({ where: { id: mockUser.id } });
    });

    it('rejects a taken employee code before creating any account', async () => {
      mockPrisma.user.findFirst.mockResolvedValueOnce({ id: 'someone-else' });

      await expect(service.onboardMember(dto, 'org-uuid-1')).rejects.toThrow(
        new ConflictException('Employee code EMP-001 is already assigned to another user.'),
      );
      expect(auth.api.signUpEmail).not.toHaveBeenCalled();
    });

    it('rejects a taken biometrics ID before creating any account', async () => {
      mockPrisma.user.findFirst.mockImplementation((args: { where: Record<string, unknown> }) =>
        Promise.resolve('biometricsId' in args.where ? { id: 'someone-else' } : null),
      );

      await expect(service.onboardMember({ ...dto, biometricsId: '42' }, 'org-uuid-1')).rejects.toThrow(
        'Biometrics ID 42 is already assigned to another user.',
      );
      expect(auth.api.signUpEmail).not.toHaveBeenCalled();
    });

    it('rejects a team from another organization before creating any account', async () => {
      mockPrisma.team.findFirst.mockResolvedValueOnce(null);

      await expect(service.onboardMember({ ...dto, teamId: 'foreign-team' }, 'org-uuid-1')).rejects.toThrow(
        'Team does not belong to the active organization',
      );
      expect(auth.api.signUpEmail).not.toHaveBeenCalled();
    });
  });

  describe('inviteMember', () => {
    const dto = { email: 'newuser@example.com', role: 'member' as const };
    const orgId = 'org-uuid-1';
    const inviterId = 'admin-uuid-1';

    it('cancels existing pending invite then creates a new one', async () => {
      await service.inviteMember(dto, orgId, inviterId);

      expect(mockPrisma.invitation.updateMany).toHaveBeenCalledWith({
        where: { email: dto.email, organizationId: orgId, status: 'pending' },
        data: { status: 'canceled' },
      });
      expect(mockPrisma.invitation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: dto.email,
            role: dto.role,
            status: 'pending',
            inviterId,
            organizationId: orgId,
          }),
        }),
      );
    });

    it('returns flat response with acceptUrl and emailSent: true', async () => {
      const result = await service.inviteMember(dto, orgId, inviterId);

      expect(result.id).toBe(mockInvitation.id);
      expect(result.email).toBe(mockInvitation.email);
      expect(result.role).toBe(mockInvitation.role);
      expect(result.status).toBe('pending');
      expect(result.acceptUrl).toBe(`http://localhost:4200/invite/${mockInvitation.id}`);
      expect(result.emailSent).toBe(true);
      expect((result as any).emailError).toBeUndefined();
    });

    it('sends invitation email with correct accept link and expiry', async () => {
      await service.inviteMember(dto, orgId, inviterId);

      expect(mockMailService.sendInvitationEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: mockInvitation.email,
          acceptUrl: `http://localhost:4200/invite/${mockInvitation.id}`,
          inviterName: 'Admin User',
          organizationName: 'Geoplan PH',
          role: 'member',
        }),
      );
      const call = mockMailService.sendInvitationEmail.mock.calls[0][0];
      expect(call.expiresAt).toBeInstanceOf(Date);
      // Should be ~7 days from now
      const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
      expect(call.expiresAt.getTime()).toBeGreaterThan(Date.now() + sevenDaysMs - 10_000);
    });

    it('sends a new email on re-invite with fresh expiry', async () => {
      const earlierInvitation = { ...mockInvitation, id: 'invite-uuid-old' };
      const newInvitation = { ...mockInvitation, id: 'invite-uuid-new', expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) };

      mockPrisma.invitation.create
        .mockResolvedValueOnce(earlierInvitation)
        .mockResolvedValueOnce(newInvitation);

      await service.inviteMember(dto, orgId, inviterId);
      await service.inviteMember(dto, orgId, inviterId);

      expect(mockMailService.sendInvitationEmail).toHaveBeenCalledTimes(2);
      const firstLink = mockMailService.sendInvitationEmail.mock.calls[0][0].acceptUrl;
      const secondLink = mockMailService.sendInvitationEmail.mock.calls[1][0].acceptUrl;
      expect(firstLink).toContain('invite-uuid-old');
      expect(secondLink).toContain('invite-uuid-new');
    });

    it('returns emailSent: false and emailError when RESEND_API_KEY is missing', async () => {
      mockEnv.RESEND_API_KEY = undefined;
      mockMailService.sendInvitationEmail.mockResolvedValueOnce({ sent: false, error: 'Resend is not configured' });

      const result = await service.inviteMember(dto, orgId, inviterId);

      expect(result.id).toBe(mockInvitation.id);
      expect(result.acceptUrl).toBe(`http://localhost:4200/invite/${mockInvitation.id}`);
      expect(result.emailSent).toBe(false);
      expect((result as any).emailError).toBe('Resend is not configured');
    });

    it('still creates the invite when CLIENT_URL is missing, with emailSent: false', async () => {
      mockEnv.CLIENT_URL = undefined;

      const result = await service.inviteMember(dto, orgId, inviterId);

      expect(result.id).toBe(mockInvitation.id);
      expect(result.emailSent).toBe(false);
      expect((result as any).emailError).toContain('CLIENT_URL');
      expect(mockMailService.sendInvitationEmail).not.toHaveBeenCalled();
    });

    it('passes teamId when provided', async () => {
      await service.inviteMember({ ...dto, teamId: 'team-uuid-1' }, orgId, inviterId);

      expect(mockPrisma.invitation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ teamId: 'team-uuid-1' }),
        }),
      );
    });

    it('rejects a team from another organization', async () => {
      mockPrisma.team.findFirst.mockResolvedValueOnce(null);

      await expect(service.inviteMember({ ...dto, teamId: 'foreign-team' }, orgId, inviterId)).rejects.toThrow(
        'Team does not belong to the active organization',
      );
      expect(mockPrisma.invitation.create).not.toHaveBeenCalled();
    });
  });

  describe('getMyInvitations', () => {
    const userEmail = 'invited@example.com';

    it('returns pending, unexpired invitations matched by email (case-insensitive)', async () => {
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      mockPrisma.invitation.findMany.mockResolvedValueOnce([
        { id: 'invite-uuid-1', role: 'member', expiresAt, organization: { name: 'Geoplan' } },
      ]);

      const result = await service.getMyInvitations(userEmail);

      expect(mockPrisma.invitation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            email: { equals: userEmail, mode: 'insensitive' },
            status: 'pending',
            expiresAt: { gt: expect.any(Date) },
          }),
        }),
      );
      expect(result).toEqual([
        { id: 'invite-uuid-1', organizationName: 'Geoplan', role: 'member', expiresAt },
      ]);
    });

    it('returns empty array when no invitations match', async () => {
      mockPrisma.invitation.findMany.mockResolvedValueOnce([]);
      const result = await service.getMyInvitations(userEmail);
      expect(result).toEqual([]);
    });

    it('does not scope query by organizationId (works with no active organization)', async () => {
      mockPrisma.invitation.findMany.mockResolvedValueOnce([]);
      await service.getMyInvitations(userEmail);
      const callArgs = mockPrisma.invitation.findMany.mock.calls[0][0];
      expect(callArgs.where).not.toHaveProperty('organizationId');
    });

    it('defaults role to "member" when invitation role is null', async () => {
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      mockPrisma.invitation.findMany.mockResolvedValueOnce([
        { id: 'invite-uuid-2', role: null, expiresAt, organization: { name: 'Acme' } },
      ]);

      const result = await service.getMyInvitations(userEmail);
      expect(result[0].role).toBe('member');
    });

    // Anonymous call rejection is enforced by the @Session() decorator on the controller
    // before the service is ever reached; the service receives a typed email string.
  });

  describe('cancelInvitation', () => {
    it('cancels a pending invitation', async () => {
      mockPrisma.invitation.findFirst.mockResolvedValue({ id: 'invite-uuid-1', status: 'pending' });

      await service.cancelInvitation('invite-uuid-1', 'org-uuid-1');

      expect(mockPrisma.invitation.update).toHaveBeenCalledWith({
        where: { id: 'invite-uuid-1' },
        data: { status: 'canceled' },
      });
    });

    it('throws NotFoundException if invitation not found', async () => {
      mockPrisma.invitation.findFirst.mockResolvedValue(null);

      await expect(service.cancelInvitation('no-id', 'org-uuid-1')).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException if invitation is not pending', async () => {
      mockPrisma.invitation.findFirst.mockResolvedValue({ id: 'invite-uuid-1', status: 'accepted' });

      await expect(service.cancelInvitation('invite-uuid-1', 'org-uuid-1')).rejects.toThrow(BadRequestException);
    });
  });

  describe('getInvitationDetails', () => {
    it('returns invitation details', async () => {
      mockPrisma.invitation.findUnique.mockResolvedValue({
        id: 'invite-uuid-1',
        email: 'newuser@example.com',
        role: 'member',
        status: 'pending',
        expiresAt: new Date('2026-12-10'),
        user: { name: 'Admin User' },
      });

      const result = await service.getInvitationDetails('invite-uuid-1');

      expect(result.email).toBe('newuser@example.com');
      expect(result.role).toBe('member');
      expect(result.inviterName).toBe('Admin User');
    });

    it('throws NotFoundException if invitation not found', async () => {
      mockPrisma.invitation.findUnique.mockResolvedValue(null);

      await expect(service.getInvitationDetails('no-id')).rejects.toThrow(NotFoundException);
    });
  });

  describe('setPassword', () => {
    // Cast through any since setPassword is typed on better-auth's API but the
    // mock factory replaces it with a jest.fn() at runtime.
    const mockedSetPassword = () => (auth.api.setPassword as unknown as jest.Mock);

    it('calls auth.api.setPassword with forwarded headers', async () => {
      mockedSetPassword().mockResolvedValue({ status: true });
      const headers = { cookie: 'better-auth.session_token=abc123' };

      await service.setPassword({ newPassword: 'NewPass123!' }, headers as never);

      expect(auth.api.setPassword).toHaveBeenCalledWith(
        expect.objectContaining({ body: { newPassword: 'NewPass123!' } }),
      );
    });

    it('throws UnauthorizedException when setPassword returns falsy', async () => {
      mockedSetPassword().mockResolvedValue(null);

      await expect(service.setPassword({ newPassword: 'NewPass123!' }, {} as never)).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });
});
