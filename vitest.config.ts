import { configDefaults, defineConfig } from 'vitest/config';

// Solo i test che girano in Node; i componenti Angular passano da `ng test` (D-39).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // `**/._*`: file AppleDouble di macOS su disco esterno, non sono test
    exclude: [...configDefaults.exclude, '**/._*'],
  },
});
