import { describe, expect, it } from 'vitest';
import {
  defaultExhibitNameFromResourceName,
  exhibitNameInputHasIllegalCharacters,
  normalizeExhibitName,
  normalizeExhibitTitle,
} from '../src/domain/resource-to-node/normalize.js';

describe('exhibit identifier normalization', () => {
  it('trims exhibit title edges only when needed', () => {
    expect(normalizeExhibitTitle('  hello  ')).toBe('hello');
    expect(normalizeExhibitTitle('mid  space')).toBe('mid  space');
  });

  it('replaces illegal characters and emoji like authorization-processor', () => {
    expect(normalizeExhibitName('a/b:c*d')).toBe('a_b_c_d');
    expect(normalizeExhibitName('hello😀world')).toBe('hello_world');
    expect(normalizeExhibitName('_keep_ends_')).toBe('_keep_ends_');
  });

  it('detects illegal input characters', () => {
    expect(exhibitNameInputHasIllegalCharacters('ok')).toBe(false);
    expect(exhibitNameInputHasIllegalCharacters('has space')).toBe(true);
  });

  it('defaults name from resourceName suffix', () => {
    expect(defaultExhibitNameFromResourceName('user/demo')).toBe('demo');
    expect(defaultExhibitNameFromResourceName('solo')).toBe('solo');
  });
});
