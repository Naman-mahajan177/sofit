import { expect, it, jest } from '@jest/globals';

jest.mock('@/db/repo', () => ({}));
jest.mock('@/store/settings', () => ({}));
jest.mock('@/scores/compute', () => ({}));
jest.mock('@/api/auth', () => ({}));

// eslint-disable-next-line import/first
import { fromBand } from '@/sync/syncEngine';

it('takes nightly measurements from the band only, not from Google Fit on the phone', () => {
  const point = (platform?: string, packageName?: string) => ({ dataSource: { platform, application: packageName ? { packageName } : undefined } });
  expect(fromBand(point('FITBIT'))).toBe(true);
  expect(fromBand(point('HEALTH_CONNECT', 'com.google.android.apps.fitness'))).toBe(false);
  expect(fromBand({})).toBe(true);
});
