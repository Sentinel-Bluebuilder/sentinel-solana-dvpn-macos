// F6.8: whatever a node reports, the app shows one ISO code, one flag, one name.
import { afterEach, describe, expect, it } from 'vitest';
import { countryName, countryNameEn, storedCountry, countryNameToCode, continentOf, flagEmoji } from '../../src/core/nodes/country';
import { applyLanguage } from '../../src/shared/i18n/catalogs';
import { setLanguage } from '../../src/shared/i18n';

describe('country normalisation (F6.8)', () => {
  it.each([
    ['The Netherlands', 'NL'], ['Turkiye', 'TR'], ['Türkiye', 'TR'], ['DR Congo', 'CD'], ['Czechia', 'CZ'],
    ['Russian Federation', 'RU'], ['Viet Nam', 'VN'], ['South Korea', 'KR'], ['UAE', 'AE'], ['UK', 'GB'],
    ['USA', 'US'], ['us', 'US'], ['  Germany ', 'DE'], ['Hong Kong SAR China', 'HK'], ['japan', 'JP'], ['Côte d’Ivoire'.replace('’', "'"), 'CI'],
  ])('%s → %s', (input, code) => expect(countryNameToCode(input)).toBe(code));
  it('unknown input gives no code (never a wrong flag)', () => {
    expect(countryNameToCode('Atlantis')).toBe('');
    expect(countryNameToCode('')).toBe('');
  });
});

describe('display names (SDK short names)', () => {
  it.each([['HK', 'Hong Kong'], ['TR', 'Turkey'], ['CD', 'DR Congo'], ['MM', 'Myanmar'], ['US', 'United States'], ['GB', 'United Kingdom'], ['DE', 'Germany'], ['IN', 'India']])('%s → %s', (code, name) => expect(countryName(code)).toBe(name));
  it('garbage is Unknown, not a crash', () => expect(countryName('???')).toBe('Unknown'));
  it('continents and flags', () => {
    expect(continentOf('in')).toBe('Asia');
    expect(flagEmoji('DE')).toBe('🇩🇪');
    expect(flagEmoji('x')).toBe('');
  });
});

describe('names on the screens follow the language; stored names stay English', () => {
  afterEach(() => setLanguage('en'));
  it('German: names in German, no political long forms, and the stored name can be read back', async () => {
    expect(await applyLanguage('de')).toBe('de');
    expect(countryName('DE')).toBe('Deutschland');
    expect(countryName('US')).toBe('Vereinigte Staaten');
    expect(countryName('HK')).toBe('Hongkong');
    expect(countryNameEn('US')).toBe('United States');
    for (const c of ['US', 'HK', 'KR', 'GB', 'CZ', 'DE']) expect(countryNameToCode(countryNameEn(c))).toBe(c);
    expect(storedCountry('United States')).toBe('Vereinigte Staaten');
    expect(storedCountry('Atlantis')).toBe('Atlantis');
    expect(countryName('???')).not.toBe('Unknown');
  });
  it('a language Intl does not know shows English, not the computer\'s own', () => {
    setLanguage('xx-none' as never);
    expect(countryName('DE')).toBe('Germany');
  });
});
