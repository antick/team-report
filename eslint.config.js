import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'site/**', 'demo-site/**', '.team-report/**', 'coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: {
      globals: {
        console: 'readonly', process: 'readonly', URL: 'readonly', fetch: 'readonly',
        setTimeout: 'readonly', document: 'readonly', window: 'readonly', location: 'readonly',
        history: 'readonly', matchMedia: 'readonly', localStorage: 'readonly',
        AbortSignal: 'readonly', Response: 'readonly', HTMLElement: 'readonly',
        HTMLInputElement: 'readonly', HTMLSelectElement: 'readonly', SVGElement: 'readonly',
        Intl: 'readonly', URLSearchParams: 'readonly', ResizeObserver: 'readonly', requestAnimationFrame: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
);
