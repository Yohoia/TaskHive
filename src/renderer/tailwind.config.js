/** @type {import('tailwindcss').Config} */
// Design tokens recovered from the original build's CSS
// (todos/web/_expo/static/css/web-af80dd762b8a05ba47a85b350588e483.css): RGB-triple CSS variables
// under :root/.dark, the semantic names the original bundle's theme module used
// (surface/content/contentSecondary/contentTertiary/contentDim/line/lineStrong), the same custom
// shadow ramp, and the original fonts. Default palette and scales stay Tailwind's own.
const path = require('node:path');

module.exports = {
  content: [
    path.join(__dirname, 'app/**/*.{ts,tsx}'),
    path.join(__dirname, 'components/**/*.{ts,tsx}'),
    path.join(__dirname, 'lib/**/*.{ts,tsx}'),
    path.join(__dirname, 'theme/**/*.{ts,tsx}'),
    // Recovered shared modules return class names too (e.g. core/avatar projectBadgeColor).
    path.join(__dirname, '../../packages/core/src/**/*.ts'),
  ],
  presets: [require('nativewind/preset')],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        surface: 'rgb(var(--surface) / <alpha-value>)',
        'surface-secondary': 'rgb(var(--surface-secondary) / <alpha-value>)',
        'surface-tertiary': 'rgb(var(--surface-tertiary) / <alpha-value>)',
        'surface-inset': 'rgb(var(--surface-inset) / <alpha-value>)',
        'surface-elevated': 'rgb(var(--surface-elevated) / <alpha-value>)',
        'surface-hover': 'rgb(var(--surface-hover) / <alpha-value>)',
        content: 'rgb(var(--text-primary) / <alpha-value>)',
        'content-secondary': 'rgb(var(--text-secondary) / <alpha-value>)',
        'content-tertiary': 'rgb(var(--text-tertiary) / <alpha-value>)',
        'content-dim': 'rgb(var(--text-dim) / <alpha-value>)',
        card: 'rgb(var(--card) / <alpha-value>)',
        line: 'rgb(var(--border-default) / <alpha-value>)',
        'line-strong': 'rgb(var(--border-strong) / <alpha-value>)',
        // Theme-independent, per the original theme module.
        accent: '#6366f1',
        danger: '#ef4444',
        scrim: 'rgba(0, 0, 0, 0.6)',
      },
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      boxShadow: {
        DEFAULT: '0px 1px 4px #00000059',
        sm: '0px 1px 1px #00000059',
        lg: '0px 4px 10px #00000059',
        '2xl': '0px 12px 38px #00000059',
      },
    },
  },
  plugins: [],
};
