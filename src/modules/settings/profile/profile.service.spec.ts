import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { auth } from '../../../core/auth/auth';
import { PrismaService } from '../../../core/database/prisma.service';
import { CloudinaryService } from '../../../shared/cloudinary/cloudinary.service';
import { ProfileSettingsService } from './profile.service';

jest.mock('../../../core/auth/auth', () => ({
  auth: {
    api: {
      changePassword: jest.fn(),
      setPassword: jest.fn(),
    } as unknown,
  },
}));

jest.mock('better-auth/node', () => ({
  fromNodeHeaders: jest.fn((h) => h),
}));

const ORG_ID = 'org-1';
const USER_ID = 'user-1';
const MEMBER_ID = 'member-1';

function createPrismaMock() {
  const tx = {
    user: { update: jest.fn() },
    member: { update: jest.fn() },
  };
  return {
    member: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    teamMember: {
      findMany: jest.fn(),
    },
    account: {
      findFirst: jest.fn(),
    },
    user: {
      update: jest.fn(),
    },
    $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    tx,
  };
}

describe('ProfileSettingsService', () => {
  let service: ProfileSettingsService;
  let prisma: ReturnType<typeof createPrismaMock>;
  let cloudinary: { uploadImage: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma = createPrismaMock();
    cloudinary = { uploadImage: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProfileSettingsService,
        { provide: PrismaService, useValue: prisma },
        { provide: CloudinaryService, useValue: cloudinary },
      ],
    }).compile();

    service = module.get(ProfileSettingsService);
  });

  function mockProfileRead(overrides?: { name?: string; bio?: string | null; image?: string | null; hasPassword?: boolean }) {
    prisma.member.findUnique.mockResolvedValue({
      id: MEMBER_ID,
      userId: USER_ID,
      role: 'member',
      jobTitle: 'Backend Developer',
      bio: overrides?.bio ?? 'Works on APIs',
      onboardingCompletedAt: new Date('2026-12-15T03:00:00Z'),
      user: {
        id: USER_ID,
        name: overrides?.name ?? 'Miguel Santos',
        email: 'demo.miguel.santos@geoplanph.com',
        image: overrides?.image ?? null,
        employeeCode: 'DEMO-SD-003',
      },
    });
    prisma.teamMember.findMany.mockResolvedValue([
      { isLead: false, team: { id: 'team-dev', name: 'System Developers', sortOrder: 2 } },
    ]);
    prisma.account.findFirst.mockResolvedValue(
      overrides?.hasPassword === false ? null : { id: 'acc-1' },
    );
  }

  it('returns the caller profile including teams and password flag', async () => {
    mockProfileRead();

    const profile = await service.getMyProfile(ORG_ID, USER_ID);

    expect(profile).toEqual({
      userId: USER_ID,
      memberId: MEMBER_ID,
      name: 'Miguel Santos',
      email: 'demo.miguel.santos@geoplanph.com',
      image: null,
      bio: 'Works on APIs',
      role: 'member',
      jobTitle: 'Backend Developer',
      employeeCode: 'DEMO-SD-003',
      onboardingCompletedAt: '2026-12-15T03:00:00.000Z',
      hasPassword: true,
      teams: [{ id: 'team-dev', name: 'System Developers', isLead: false }],
    });
  });

  it('throws ForbiddenException when caller is not a member of the organization', async () => {
    prisma.member.findUnique.mockResolvedValue(null);
    prisma.teamMember.findMany.mockResolvedValue([]);
    prisma.account.findFirst.mockResolvedValue(null);

    await expect(service.getMyProfile(ORG_ID, USER_ID)).rejects.toThrow(ForbiddenException);
  });

  it('updates name and bio in a single transaction', async () => {
    prisma.member.findUnique
      .mockResolvedValueOnce({ id: MEMBER_ID, userId: USER_ID })
      .mockResolvedValueOnce({
        id: MEMBER_ID,
        userId: USER_ID,
        role: 'member',
        jobTitle: 'Backend Developer',
        bio: 'Updated bio',
        onboardingCompletedAt: null,
        user: {
          id: USER_ID,
          name: 'Miguel S.',
          email: 'demo.miguel.santos@geoplanph.com',
          image: null,
          employeeCode: 'DEMO-SD-003',
        },
      });
    prisma.teamMember.findMany.mockResolvedValue([]);
    prisma.account.findFirst.mockResolvedValue({ id: 'acc-1' });

    const updated = await service.updateMyProfile(ORG_ID, USER_ID, {
      name: '  Miguel S.  ',
      bio: '  Updated bio  ',
    });

    expect(prisma.tx.user.update).toHaveBeenCalledWith({
      where: { id: USER_ID },
      data: { name: 'Miguel S.' },
    });
    expect(prisma.tx.member.update).toHaveBeenCalledWith({
      where: { id: MEMBER_ID },
      data: { bio: 'Updated bio' },
    });
    expect(updated.name).toBe('Miguel S.');
    expect(updated.bio).toBe('Updated bio');
  });

  it('uploads and clears the caller profile photo via Cloudinary', async () => {
    prisma.member.findUnique.mockResolvedValue({ id: MEMBER_ID, userId: USER_ID });
    const url = 'https://res.cloudinary.com/demo/image/upload/v1/meedo-v3/avatars/org-1/miguel.jpg';
    cloudinary.uploadImage.mockResolvedValue({ secure_url: url });
    prisma.user.update.mockResolvedValue({ image: url });
    const file = { mimetype: 'image/jpeg', buffer: Buffer.from('jpg') } as Express.Multer.File;

    const uploaded = await service.uploadMyPhoto(ORG_ID, USER_ID, file);
    expect(cloudinary.uploadImage).toHaveBeenCalledWith(file, `meedo-v3/avatars/${ORG_ID}`);
    expect(uploaded).toEqual({ image: url });

    const cleared = await service.clearMyPhoto(ORG_ID, USER_ID);
    expect(prisma.user.update).toHaveBeenLastCalledWith({
      where: { id: USER_ID },
      data: { image: null },
    });
    expect(cleared).toEqual({ image: null });
  });

  it('uses changePassword when the user already has a password and setPassword when OAuth-only', async () => {
    const mockedChange = auth.api.changePassword as unknown as jest.Mock;
    const mockedSet = auth.api.setPassword as unknown as jest.Mock;
    prisma.member.findUnique.mockResolvedValue({ id: MEMBER_ID, userId: USER_ID });

    // User already has a password -> requires currentPassword
    prisma.account.findFirst.mockResolvedValueOnce({ id: 'acc-1' });
    await expect(
      service.updateMyPassword(ORG_ID, USER_ID, { newPassword: 'NewPassword123!' }, {}),
    ).rejects.toThrow(BadRequestException);

    prisma.account.findFirst.mockResolvedValueOnce({ id: 'acc-1' });
    mockedChange.mockResolvedValueOnce({ token: 'tok' });
    const changed = await service.updateMyPassword(
      ORG_ID,
      USER_ID,
      { currentPassword: 'OldPassword123!', newPassword: 'NewPassword123!' },
      { cookie: 'sid=1' },
    );
    expect(mockedChange).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          currentPassword: 'OldPassword123!',
          newPassword: 'NewPassword123!',
          revokeOtherSessions: false,
        },
      }),
    );
    expect(changed).toEqual({ message: 'Password updated.', hasPassword: true });

    // OAuth-only user -> calls setPassword
    prisma.account.findFirst.mockResolvedValueOnce(null);
    mockedSet.mockResolvedValueOnce({ status: true });
    const setRes = await service.updateMyPassword(
      ORG_ID,
      USER_ID,
      { newPassword: 'NewPassword123!' },
      { cookie: 'sid=1' },
    );
    expect(mockedSet).toHaveBeenCalledWith(
      expect.objectContaining({ body: { newPassword: 'NewPassword123!' } }),
    );
    expect(setRes).toEqual({ message: 'Password set.', hasPassword: true });
  });
});
