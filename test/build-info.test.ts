import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { BUILD_INFO } from '../src/build-info.js';

describe('build info', () => {
  it('reports the package.json version', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(BUILD_INFO.version).toBe(pkg.version);
    expect(typeof BUILD_INFO.commit).toBe('string');
  });
});
