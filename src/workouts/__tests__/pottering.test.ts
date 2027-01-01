import { expect, test } from '@jest/globals';

import { isPottering } from '../merge';

const walk = (source: string, minutes: number, km: number | null) => ({
  type: 'WALKING', source, start: '2027-01-01T12:07:00Z', end: new Date(Date.parse('2027-01-01T12:07:00Z') + minutes * 60_000).toISOString(), distance_m: km == null ? null : km * 1000,
});

test('1.6 km in two and a half hours is not a walk, and a real one is', () => {
  expect(isPottering(walk('Google Fit', 148, 1.59))).toBe(true);
  expect(isPottering(walk('Google Fit', 49, 3.4))).toBe(false);
  expect(isPottering(walk('Google Fit', 49, null))).toBe(false);
  expect(isPottering(walk('band', 148, 1.59))).toBe(false);
});
