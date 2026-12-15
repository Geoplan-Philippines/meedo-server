/**
 * Geographic location of the office where the biometric device lives (Geoplan
 * Philippines, Inc.). A door tap always happens here, so this is stamped on
 * every biometric event.
 */
export const OFFICE_LOCATION = {
  latitude: 14.6014391,
  longitude: 121.013768,
} as const;

/** One raw door-access tap pushed from the on-premise biometric agent. */
export interface BiometricTap {
  /** Device-side employee number, matched against `User.biometricsId`. */
  biometricsId: string;
  /** UTC instant of the tap. */
  timestamp: Date;
  /** Stable per-tap key used to dedupe overlapping ingest retries. */
  externalId: string;
}

export type BiometricIngestStatus = 'ingested' | 'duplicate' | 'unknown_biometrics_id';

export interface BiometricIngestEventResult {
  externalId: string;
  status: BiometricIngestStatus;
}

export interface AttendanceUpdateTarget {
  employeeId: string;
  date: string;
}

export interface BiometricIngestResult {
  ingested: number;
  duplicates: number;
  unknown: number;
  results: BiometricIngestEventResult[];
  affected: AttendanceUpdateTarget[];
}

export interface BiometricDirectoryUser {
  employeeNo: string;
  name: string;
  userType: string;
  enabled: boolean;
}

export interface BiometricDirectorySnapshot {
  users: BiometricDirectoryUser[];
  lastSyncedAt: string | null;
}

export interface BiometricDirectorySyncResult {
  total: number;
  created: number;
  updated: number;
  removed: number;
  syncedAt: string;
}
