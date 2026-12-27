import { afterEach, describe, expect, it } from 'bun:test';
import { getEnvValue, isEnvConfigured, isPlaceholderValue } from '../utils/env';

const TEST_KEY = 'ATLAS_TEST_ENV_VALUE';
const TEST_OTHER_KEY = 'ATLAS_TEST_ENV_OTHER';

describe('environment configuration helpers', () => {
  afterEach(() => {
    delete process.env[TEST_KEY];
    delete process.env[TEST_OTHER_KEY];
  });

  it('treats blank and template placeholder values as missing', () => {
    expect(isPlaceholderValue('')).toBe(true);
    expect(isPlaceholderValue('   ')).toBe(true);
    expect(isPlaceholderValue('your_openai_api_key_here')).toBe(true);
    expect(isPlaceholderValue('your_cloud_name')).toBe(true);
    expect(isPlaceholderValue('your_email@gmail.com')).toBe(true);
    expect(isPlaceholderValue('actual-secret-value')).toBe(false);
  });

  it('returns null for placeholder values and the trimmed real value otherwise', () => {
    process.env[TEST_KEY] = '  your_key_here  ';
    expect(getEnvValue(TEST_KEY)).toBeNull();

    process.env[TEST_KEY] = '  real-value-123  ';
    expect(getEnvValue(TEST_KEY)).toBe('real-value-123');
  });

  it('requires every key to be configured', () => {
    process.env[TEST_KEY] = 'your_key_here';
    process.env[TEST_OTHER_KEY] = 'real-value';
    expect(isEnvConfigured(TEST_KEY, TEST_OTHER_KEY)).toBe(false);
    expect(isEnvConfigured(TEST_OTHER_KEY)).toBe(true);
    expect(isEnvConfigured()).toBe(false);
  });
});
