import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    // .claude/hooks is named because a leading dot can hide it from **.
    include: ['**/*.spec.ts', '.claude/hooks/*.spec.ts'],
  },
});
