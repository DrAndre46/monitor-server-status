// @ts-check
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import angular from 'angular-eslint';

export default tseslint.config(
  {
    // `**/._*`: file AppleDouble di macOS su disco esterno, binari, non sono sorgenti
    ignores: ['dist/', '.angular/', '.vercel/', 'coverage/', 'node_modules/', 'samples/', '**/._*'],
  },
  {
    files: ['**/*.ts'],
    extends: [eslint.configs.recommended, tseslint.configs.strict, tseslint.configs.stylistic],
    rules: {
      // `any` e asserzioni non-null vietati da §13.4: si usa `unknown` più un controllo del tipo
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      // Un componente può non avere membri: il decoratore gli dà comunque un ruolo
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      // Funzioni sotto le 40 righe (D-28, §13.4)
      'max-lines-per-function': ['error', { max: 40, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    // Frontend: regole Angular. Il prefisso `app-` e le classi senza suffisso seguono D-40 e §13.4
    files: ['src/**/*.ts'],
    extends: [angular.configs.tsRecommended],
    processor: angular.processInlineTemplates,
    rules: {
      '@angular-eslint/directive-selector': [
        'error',
        { type: 'attribute', prefix: 'app', style: 'camelCase' },
      ],
      '@angular-eslint/component-selector': [
        'error',
        { type: 'element', prefix: 'app', style: 'kebab-case' },
      ],
      '@angular-eslint/prefer-on-push-component-change-detection': 'error',
      '@angular-eslint/prefer-inject': 'error',
    },
  },
  {
    files: ['src/**/*.html'],
    extends: [angular.configs.templateRecommended, angular.configs.templateAccessibility],
    rules: {},
  },
  {
    // I test raggruppano molti casi in un solo `describe`: il limite delle 40 righe non vale
    files: ['**/*.spec.ts', 'tests/**/*.ts'],
    rules: {
      'max-lines-per-function': 'off',
    },
  },
);
