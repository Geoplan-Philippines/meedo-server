import { BadRequestException, ValidationPipe } from '@nestjs/common';

import { InviteMemberDTO } from './invite-member.dto';
import { OnboardMemberDTO } from './onboard-member.dto';
import { UpdateMemberDTO } from './update-member.dto';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const validate = <T>(metatype: new () => T, value: Record<string, unknown>): Promise<T> =>
  pipe.transform(value, { type: 'body', metatype }) as Promise<T>;
const messagesOf = async (promise: Promise<unknown>): Promise<string[]> => {
  try {
    await promise;
    return [];
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    return (error.getResponse() as { message: string[] }).message;
  }
};

describe('member DTOs', () => {
  const onboard = { name: ' Juan ', email: ' Juan@Geoplan.PH ', password: 'password123', employeeCode: ' EMP-001 ' };

  it('trims onboarding fields and lower-cases the email', async () => {
    const dto = await validate(OnboardMemberDTO, onboard);
    expect(dto).toMatchObject({ name: 'Juan', email: 'juan@geoplan.ph', employeeCode: 'EMP-001' });
  });

  it.each([undefined, null, '', '   '])('requires an employee code when onboarding (%p)', async (employeeCode) => {
    const messages = await messagesOf(validate(OnboardMemberDTO, { ...onboard, employeeCode }));
    expect(messages).toContain('Employee code is required');
  });

  it('keeps the code when an edit leaves it out', async () => {
    const dto = await validate(UpdateMemberDTO, { name: 'Juan' });
    expect(dto.employeeCode).toBeUndefined();
  });

  it.each([null, '', '  '])('never clears the employee code on edit (%p)', async (employeeCode) => {
    const messages = await messagesOf(validate(UpdateMemberDTO, { employeeCode }));
    expect(messages).toContain('Employee code is required');
  });

  it('trims jobTitle on InviteMemberDTO and enforces max length 120', async () => {
    const dto = await validate(InviteMemberDTO, {
      email: 'NewUser@Geoplan.PH',
      role: 'member',
      jobTitle: '  GIS Engineer  ',
    });
    expect(dto).toMatchObject({ email: 'newuser@geoplan.ph', jobTitle: 'GIS Engineer' });

    const errors = await messagesOf(
      validate(InviteMemberDTO, {
        email: 'newuser@geoplan.ph',
        role: 'member',
        jobTitle: 'a'.repeat(121),
      }),
    );
    expect(errors.length).toBeGreaterThan(0);
  });

  it('accepts jobTitle (trimmed, empty, or null), isLead, and resetOnboarding on UpdateMemberDTO', async () => {
    const trimmed = await validate(UpdateMemberDTO, {
      jobTitle: '  Team Lead  ',
      isLead: true,
      resetOnboarding: true,
    });
    expect(trimmed).toMatchObject({ jobTitle: 'Team Lead', isLead: true, resetOnboarding: true });

    const clearedNull = await validate(UpdateMemberDTO, { jobTitle: null });
    expect(clearedNull.jobTitle).toBeNull();

    const clearedEmpty = await validate(UpdateMemberDTO, { jobTitle: '   ' });
    expect(clearedEmpty.jobTitle).toBe('');

    const tooLong = await messagesOf(validate(UpdateMemberDTO, { jobTitle: 'x'.repeat(121) }));
    expect(tooLong.length).toBeGreaterThan(0);
  });
});
