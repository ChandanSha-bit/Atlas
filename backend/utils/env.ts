/**
 * Helpers for reading environment variables while treating template placeholder
 * values (copied from .env.example) the same as missing configuration.
 */

const PLACEHOLDER_PATTERNS: RegExp[] = [
  /^your[_-]/i,
  /_here$/i,
  /^changeme$/i,
  /^placeholder$/i,
  /^replace[_-]?me$/i,
  /^<.*>$/,
  /^\.{3,}$/,
  /^x{3,}$/i,
];

export const isPlaceholderValue = (value: string): boolean => {
  const trimmed = value.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
};

export const getEnvValue = (key: string): string | null => {
  const value = (process.env[key] || '').trim();
  if (!value || isPlaceholderValue(value)) return null;
  return value;
};

export const isEnvConfigured = (...keys: string[]): boolean =>
  keys.length > 0 && keys.every((key) => getEnvValue(key) !== null);
