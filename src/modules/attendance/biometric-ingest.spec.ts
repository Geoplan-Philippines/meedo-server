import { INestApplication, SetMetadata, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { AttendanceUpdatesGuard } from './attendance-updates.guard';
import { AttendanceUpdatesService } from './attendance-updates.service';
import { BIOMETRIC_INGEST_KEY, BiometricKeyGuard, isBiometricKeyValid } from './biometrics/biometric-key.guard';
import { BiometricSyncService } from './biometrics/biometric-sync.service';

jest.mock('@thallesp/nestjs-better-auth', () => ({
  ...jest.requireActual<Record<string, unknown>>('@thallesp/nestjs-better-auth'),
  OptionalAuth: () => SetMetadata('OPTIONAL', true),
}));

const INGEST_KEY = 'test-biometric-key-0123456789-abcdefghij';
const event = { externalId: 'tap-1', biometricsId: '1001', timestamp: '2026-12-14T00:00:00.000Z' };
const endpoints = [
  ['/attendance/event', event],
  ['/attendance/events/biometric/batch', { events: [event] }],
] as const;

describe('Biometric ingest requires x-biometric-key', () => {
  let app: INestApplication;
  const ingest = jest.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AttendanceController],
      providers: [
        BiometricKeyGuard,
        { provide: BIOMETRIC_INGEST_KEY, useValue: INGEST_KEY },
        { provide: AttendanceService, useValue: { ingestBiometricAccessDetailed: ingest } },
        { provide: BiometricSyncService, useValue: {} },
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
  });

  afterAll(async () => {
    await app?.close();
  });

  describe.each(endpoints)('POST %s', (path, body) => {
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

describe('Biometric ingest fails closed when BIOMETRIC_INGEST_KEY is unset', () => {
  let app: INestApplication;
  const ingest = jest.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AttendanceController],
      providers: [
        BiometricKeyGuard,
        { provide: BIOMETRIC_INGEST_KEY, useValue: undefined },
        { provide: AttendanceService, useValue: { ingestBiometricAccessDetailed: ingest } },
        { provide: BiometricSyncService, useValue: {} },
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

  it('rejects ingest with 401 when no key is configured', async () => {
    const response = await request(app.getHttpServer())
      .post('/attendance/event')
      .set('x-biometric-key', INGEST_KEY)
      .send(event);

    expect(response.status).toBe(401);
    expect(ingest).not.toHaveBeenCalled();
  });
});
