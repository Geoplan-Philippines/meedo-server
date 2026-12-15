import { INestApplication, SetMetadata, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { AttendanceUpdatesGuard } from './attendance-updates.guard';
import { AttendanceUpdatesService } from './attendance-updates.service';
import { BiometricDirectoryService } from './biometrics/biometric-directory.service';
import { BIOMETRIC_INGEST_KEY, BiometricKeyGuard, isBiometricKeyValid } from './biometrics/biometric-key.guard';

jest.mock('@thallesp/nestjs-better-auth', () => ({
  ...jest.requireActual<Record<string, unknown>>('@thallesp/nestjs-better-auth'),
  OptionalAuth: () => SetMetadata('OPTIONAL', true),
}));

const INGEST_KEY = 'test-biometric-key-0123456789-abcdefghij';
const event = { externalId: 'tap-1', biometricsId: '1001', timestamp: '2026-12-14T00:00:00.000Z' };
const postEndpoints = [
  ['/attendance/event', event],
  ['/attendance/events/biometric/batch', { events: [event] }],
] as const;
const deviceUsersPayload = {
  users: [{ employeeNo: ' 1001 ', name: ' Ada Lovelace ', userType: ' normal ', enabled: true }],
};

describe('Biometric agent endpoints require x-biometric-key', () => {
  let app: INestApplication;
  const ingest = jest.fn();
  const getRegisteredBiometricIds = jest.fn();
  const replaceDirectory = jest.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AttendanceController],
      providers: [
        BiometricKeyGuard,
        { provide: BIOMETRIC_INGEST_KEY, useValue: INGEST_KEY },
        {
          provide: AttendanceService,
          useValue: {
            ingestBiometricAccessDetailed: ingest,
            getRegisteredBiometricIds,
          },
        },
        {
          provide: BiometricDirectoryService,
          useValue: { replaceDirectory },
        },
        { provide: AttendanceUpdatesService, useValue: {} },
      ],
    })
      .overrideGuard(AttendanceUpdatesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  beforeEach(() => {
    ingest.mockReset();
    ingest.mockResolvedValue({ ingested: 1, duplicates: 0, unknown: 0, events: [], affected: [] });
    getRegisteredBiometricIds.mockReset();
    getRegisteredBiometricIds.mockResolvedValue(['1001', '1002']);
    replaceDirectory.mockReset();
    replaceDirectory.mockResolvedValue({
      total: 1,
      created: 1,
      updated: 0,
      removed: 0,
      syncedAt: '2026-12-15T00:00:00.000Z',
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  describe.each(postEndpoints)('POST %s', (path, body) => {
    it('returns 401 without the header', async () => {
      const response = await request(app.getHttpServer()).post(path).send(body);

      expect(response.status).toBe(401);
      expect(ingest).not.toHaveBeenCalled();
    });

    it('returns 401 with a wrong key of the same length', async () => {
      const wrongKey = INGEST_KEY.replace(/.$/, 'X');

      const response = await request(app.getHttpServer()).post(path).set('x-biometric-key', wrongKey).send(body);

      expect(response.status).toBe(401);
      expect(ingest).not.toHaveBeenCalled();
    });

    it('returns 401 with a key of a different length', async () => {
      const response = await request(app.getHttpServer()).post(path).set('x-biometric-key', 'short').send(body);

      expect(response.status).toBe(401);
      expect(ingest).not.toHaveBeenCalled();
    });

    it('ingests with the correct key', async () => {
      const response = await request(app.getHttpServer()).post(path).set('x-biometric-key', INGEST_KEY).send(body);

      expect(response.status).toBe(201);
      expect(ingest).toHaveBeenCalledWith([
        { externalId: 'tap-1', biometricsId: '1001', timestamp: new Date(event.timestamp) },
      ]);
    });
  });

  describe('GET /attendance/biometrics/ids', () => {
    it('returns 401 without the header', async () => {
      const response = await request(app.getHttpServer()).get('/attendance/biometrics/ids');

      expect(response.status).toBe(401);
      expect(getRegisteredBiometricIds).not.toHaveBeenCalled();
    });

    it('returns 401 with a wrong key', async () => {
      const response = await request(app.getHttpServer())
        .get('/attendance/biometrics/ids')
        .set('x-biometric-key', 'wrong-key');

      expect(response.status).toBe(401);
      expect(getRegisteredBiometricIds).not.toHaveBeenCalled();
    });

    it('returns registered IDs with the correct key', async () => {
      const response = await request(app.getHttpServer())
        .get('/attendance/biometrics/ids')
        .set('x-biometric-key', INGEST_KEY);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ biometricsIds: ['1001', '1002'] });
    });
  });

  describe('PUT /attendance/biometrics/users', () => {
    it('returns 401 without the header', async () => {
      const response = await request(app.getHttpServer())
        .put('/attendance/biometrics/users')
        .send(deviceUsersPayload);

      expect(response.status).toBe(401);
      expect(replaceDirectory).not.toHaveBeenCalled();
    });

    it('returns 401 with a wrong key', async () => {
      const response = await request(app.getHttpServer())
        .put('/attendance/biometrics/users')
        .set('x-biometric-key', INGEST_KEY.replace(/.$/, 'X'))
        .send(deviceUsersPayload);

      expect(response.status).toBe(401);
      expect(replaceDirectory).not.toHaveBeenCalled();
    });

    it('rejects malformed payloads with 400 when authenticated', async () => {
      const response = await request(app.getHttpServer())
        .put('/attendance/biometrics/users')
        .set('x-biometric-key', INGEST_KEY)
        .send({ users: [{ employeeNo: '   ', enabled: 'yes' }] });

      expect(response.status).toBe(400);
      expect(replaceDirectory).not.toHaveBeenCalled();
    });

    it('trims fields, applies defaults, and syncs with the correct key', async () => {
      const response = await request(app.getHttpServer())
        .put('/attendance/biometrics/users')
        .set('x-biometric-key', INGEST_KEY)
        .send({
          users: [
            { employeeNo: ' 1001 ', name: ' Ada Lovelace ', userType: ' normal ', enabled: true },
            { employeeNo: '1002' },
          ],
        });

      expect(response.status).toBe(200);
      expect(replaceDirectory).toHaveBeenCalledWith([
        { employeeNo: '1001', name: 'Ada Lovelace', userType: 'normal', enabled: true },
        { employeeNo: '1002', name: '', userType: 'normal', enabled: true },
      ]);
    });
  });
});

describe('isBiometricKeyValid', () => {
  it('accepts only the exact key', () => {
    expect(isBiometricKeyValid(INGEST_KEY, INGEST_KEY)).toBe(true);
    expect(isBiometricKeyValid(`${INGEST_KEY} `, INGEST_KEY)).toBe(false);
    expect(isBiometricKeyValid(INGEST_KEY.toUpperCase(), INGEST_KEY)).toBe(false);
  });

  it('rejects missing, empty, and repeated headers', () => {
    expect(isBiometricKeyValid(undefined, INGEST_KEY)).toBe(false);
    expect(isBiometricKeyValid('', INGEST_KEY)).toBe(false);
    expect(isBiometricKeyValid([INGEST_KEY, INGEST_KEY], INGEST_KEY)).toBe(false);
  });

  it('never matches when no key is configured', () => {
    expect(isBiometricKeyValid('', '')).toBe(false);
    expect(isBiometricKeyValid(INGEST_KEY, undefined)).toBe(false);
    expect(isBiometricKeyValid(undefined, undefined)).toBe(false);
  });
});

describe('Biometric agent endpoints fail closed when BIOMETRIC_INGEST_KEY is unset', () => {
  let app: INestApplication;
  const ingest = jest.fn();
  const getRegisteredBiometricIds = jest.fn();
  const replaceDirectory = jest.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AttendanceController],
      providers: [
        BiometricKeyGuard,
        { provide: BIOMETRIC_INGEST_KEY, useValue: undefined },
        {
          provide: AttendanceService,
          useValue: {
            ingestBiometricAccessDetailed: ingest,
            getRegisteredBiometricIds,
          },
        },
        { provide: BiometricDirectoryService, useValue: { replaceDirectory } },
        { provide: AttendanceUpdatesService, useValue: {} },
      ],
    })
      .overrideGuard(AttendanceUpdatesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('rejects event ingest with 401 when no key is configured', async () => {
    const response = await request(app.getHttpServer())
      .post('/attendance/event')
      .set('x-biometric-key', INGEST_KEY)
      .send(event);

    expect(response.status).toBe(401);
    expect(ingest).not.toHaveBeenCalled();
  });

  it('rejects registered IDs lookup with 401 when no key is configured', async () => {
    const response = await request(app.getHttpServer())
      .get('/attendance/biometrics/ids')
      .set('x-biometric-key', INGEST_KEY);

    expect(response.status).toBe(401);
    expect(getRegisteredBiometricIds).not.toHaveBeenCalled();
  });

  it('rejects device user directory sync with 401 when no key is configured', async () => {
    const response = await request(app.getHttpServer())
      .put('/attendance/biometrics/users')
      .set('x-biometric-key', INGEST_KEY)
      .send(deviceUsersPayload);

    expect(response.status).toBe(401);
    expect(replaceDirectory).not.toHaveBeenCalled();
  });
});
