import { expect, test } from '@jest/globals';

import { toBase64, toXlsx } from '../xlsx';

test('the file is a zip, and base64 matches the built-in one', () => {
  const b = toXlsx([{ name: 'Days', head: ['Date', 'Steps'], rows: [['2027-01-01', 8323], ['=1+1', null]] }]);
  expect([...b.slice(0, 4)]).toEqual([0x50, 0x4b, 3, 4]);
  for (const n of [b.length, b.length - 1, b.length - 2]) expect(toBase64(b.slice(0, n))).toBe(btoa(String.fromCharCode(...b.slice(0, n))));
  // Kept as text, so a name from another app never runs as a formula.
  const text = String.fromCharCode(...b);
  expect(text).toContain('<t xml:space="preserve">=1+1</t>');
  expect(text).not.toContain('<f>');
});
