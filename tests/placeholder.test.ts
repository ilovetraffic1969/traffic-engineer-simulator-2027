import { expect, test } from 'vitest';
import config from '../vite.config';
import { STATUS } from '../src/placeholder';

test('the placeholder page has a status line', () => {
  expect(STATUS.length).toBeGreaterThan(0);
});

test('the base path matches the repository name, or the live page loads blank', () => {
  expect(config.base).toBe('/traffic-engineer-simulator-2027/');
});
