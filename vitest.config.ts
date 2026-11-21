import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx', 'lib/**/*.test.ts', 'lib/**/*.test.tsx', 'ingest/**/*.test.ts'],
    environment: 'node',
    // Never use the developer's own CLAUDE_PROFILES: its profiles would replace
    // the dirs tests set up. Empty means "not set".
    env: { CLAUDE_PROFILES: '' },
  },
  resolve: {
    alias: {
      '@': path.join(process.cwd(), '.'),
    },
  },
});
