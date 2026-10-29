import { defineConfig } from 'vitest/config';

// Solo i test che girano in Node; i componenti Angular passano da `ng test` (D-39).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
