import { BadRequestException, ValidationPipe } from '@nestjs/common';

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
});
