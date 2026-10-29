import { defineConfig } from 'vitest/config';

// Test del codice Node (core/, server/, api/). I componenti Angular si provano con `ng test`,
// che usa anch'esso Vitest ma compila i template con il compilatore di Angular (D-14).
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    globals: true,
  },
});
