import { expect, test } from '@jest/globals';

import { type PairedDevice, pickBand } from '../googleHealth';

const device = (deviceVersion: string, lastSyncTime?: string) => ({ deviceVersion, lastSyncTime }) as PairedDevice;

test('the band is picked over the phone, however recently the phone synced', () => {
  const band = device('Fitbit Air', '2027-01-01T08:00:00Z');
  expect(pickBand([device('MobileTrack', '2027-01-01T11:55:00Z'), band])).toBe(band);
});

test('the band in use wins over an old one, and a phone alone is no band', () => {
  const now = device('Fitbit Air', '2027-01-01T08:00:00Z');
  expect(pickBand([device('Inspire 3', '2024-05-01T08:00:00Z'), now])).toBe(now);
  expect(pickBand([device('MobileTrack', '2027-01-01T11:55:00Z')])).toBeNull();
});
