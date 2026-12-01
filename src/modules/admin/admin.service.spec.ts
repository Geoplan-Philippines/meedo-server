import { ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AdminService } from './admin.service';
import { auth } from '../../core/auth/auth';

jest.mock('../../core/auth/auth', () => ({
  auth: {
    api: {
      signUpEmail: jest.fn(),
      addMember: jest.fn(),
    },
  },
}));

const mockPrisma = {
  user: { delete: jest.fn(), update: jest.fn(), findFirst: jest.fn() },
  team: { findFirst: jest.fn() },
};

// A getter, so the mock object is read when the service runs, after it is initialised.
jest.mock('../../core/database/prisma.client', () => ({
  get prisma() {
    return mockPrisma;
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

describe('AdminService', () => {
  let service: AdminService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [AdminService],
    }).compile();

    service = module.get<AdminService>(AdminService);
    jest.clearAllMocks();
    mockPrisma.user.delete.mockResolvedValue(mockUser);
    mockPrisma.user.update.mockResolvedValue(mockUser);
    mockPrisma.user.findFirst.mockResolvedValue(null);
    mockPrisma.team.findFirst.mockResolvedValue({ id: 'team-uuid-1' });
  });

  describe('onboardMember', () => {
    const dto = {
      name: 'Juan Dela Cruz',
      email: 'juan@geoplan.ph',
      password: 'password123',
      employeeCode: 'EMP-001',
    };

    it('creates a user and adds them to the organization', async () => {
      jest.mocked(auth.api.signUpEmail).mockResolvedValue({ token: 'example-token', user: mockUser });
      jest.mocked(auth.api.addMember).mockResolvedValue(mockMember);

      const result = await service.onboardMember(dto, 'org-uuid-1');

      expect(auth.api.signUpEmail).toHaveBeenCalledWith({
        body: {
          name: dto.name,
          email: dto.email,
          password: dto.password,
        },
      });
      expect(auth.api.addMember).toHaveBeenCalledWith({
        body: {
          userId: mockUser.id,
          role: 'member',
          organizationId: 'org-uuid-1',
          teamId: undefined,
        },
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
      jest.mocked(auth.api.signUpEmail).mockResolvedValue({ token: 'example-token', user: mockUser });
      jest.mocked(auth.api.addMember).mockResolvedValue(mockMember);

      await service.onboardMember({ ...dto, role: 'admin' }, 'org-uuid-1');

      expect(jest.mocked(auth.api.addMember).mock.calls[0][0]).toMatchObject({ body: { role: 'admin' } });
    });

    it('defaults to member role when role is not provided', async () => {
      jest.mocked(auth.api.signUpEmail).mockResolvedValue({ token: 'example-token', user: mockUser });
      jest.mocked(auth.api.addMember).mockResolvedValue(mockMember);

      await service.onboardMember(dto, 'org-uuid-1');

      expect(jest.mocked(auth.api.addMember).mock.calls[0][0]).toMatchObject({ body: { role: 'member' } });
    });

    it('passes teamId when provided', async () => {
      jest.mocked(auth.api.signUpEmail).mockResolvedValue({ token: 'example-token', user: mockUser });
      jest.mocked(auth.api.addMember).mockResolvedValue(mockMember);

      await service.onboardMember({ ...dto, teamId: 'team-uuid-1' }, 'org-uuid-1');

      expect(jest.mocked(auth.api.addMember).mock.calls[0][0]).toMatchObject({ body: { teamId: 'team-uuid-1' } });
    });

    it('throws when signUpEmail fails', async () => {
      jest.mocked(auth.api.signUpEmail).mockRejectedValue(new Error('Email already exists'));

      await expect(service.onboardMember(dto, 'org-uuid-1')).rejects.toThrow('Email already exists');
    });

    it('throws when addMember fails and removes the half-created user', async () => {
      jest.mocked(auth.api.signUpEmail).mockResolvedValue({ token: 'example-token', user: mockUser });
      jest.mocked(auth.api.addMember).mockRejectedValue(new Error('Failed to add member'));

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
});
