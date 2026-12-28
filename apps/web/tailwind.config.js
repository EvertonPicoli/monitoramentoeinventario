/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        brand: {
          50: '#e8f1fb',
          100: '#cfe1f6',
          200: '#9ec3ec',
          300: '#6da5e3',
          400: '#3d87d9',
          500: '#206bc4',
          600: '#0054a6',
          700: '#00478e',
          800: '#003a75',
          900: '#002c5a',
          950: '#182433',
        },
        tabler: {
          bg: '#f6f8fb',
          card: '#ffffff',
          border: '#dce1e7',
          sidebar: '#182433',
          darkBg: '#151f2c',
          darkCard: '#1b2434',
          darkBorder: '#243044',
          muted: '#667382',
          green: '#2fb344',
          azure: '#4299e1',
          orange: '#f76707',
          red: '#d63939',
          yellow: '#f59f00',
        },
      },
      boxShadow: {
        card: '0 1px 2px rgba(24, 36, 51, 0.04)',
        'card-hover': '0 4px 12px rgba(24, 36, 51, 0.08)',
      },
    },
  },
  plugins: [],
};
