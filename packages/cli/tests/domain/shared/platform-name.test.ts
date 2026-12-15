import { describe, expect, it } from 'vitest';
import { normalizeResourceName } from '../../../src/domain/resource/create';
import { normalizeCollectionName } from '../../../src/domain/collection/create';
import { normalizeExhibitName } from '@freelog-cli/auth-cli';

describe.each([
  ['resource', normalizeResourceName],
  ['collection', normalizeCollectionName],
] as const)('%s identifier character rules', (_subject, normalize) => {
  it.each([
    ['a @#$😀 b', 'a_b'],
    ['合法__name', '合法__name'],
    ['a__ @__b', 'a_____b'],
    ['a👨‍👩‍👧‍👦✈️b', 'a_b'],
    ['  title  ', '_title_'],
    ['x'.repeat(61), 'x'.repeat(61)],
  ])('normalizes %s without applying domain length or trim rules', (raw, expected) => {
    expect(normalize(raw)).toBe(expected);
  });
});

describe('node exhibit identifiers follow the authorization component', () => {
  it.each([
    ['合法__name', '合法_name'],
    ['a__ @__b', 'a_b'],
    ['a @#$😀 b', 'a_b'],
    ['  title  ', '_title_'],
  ])('normalizes %s before node-local uniqueness lookup', (raw, expected) => {
    expect(normalizeExhibitName(raw)).toBe(expected);
  });
});
