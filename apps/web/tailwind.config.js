/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          50: '#F4F7FB',
          100: '#E6EDF6',
          200: '#C9D8EA',
          300: '#9FB8D6',
          400: '#6E90BC',
          500: '#476FA1',
          600: '#2F5384',
          700: '#1F3D6B',
          800: '#152E54',
          900: '#0B1F3A',
          950: '#071427',
          DEFAULT: '#0B1F3A',
        },
        volt: {
          50: '#EBFCF3',
          100: '#D0F8E2',
          200: '#A2EFC7',
          300: '#6BE0A6',
          400: '#35D48B',
          500: '#16D97F',
          600: '#0DB568',
          700: '#0C9155',
          800: '#0D7245',
          900: '#0B5D3A',
          DEFAULT: '#16D97F',
        },
        ink: '#0F172A',
        muted: '#64748B',
        canvas: '#F5F7FA',
      },
      fontFamily: {
        sans: [
          'Inter',
          'Segoe UI',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
      },
      boxShadow: {
        card: '0 1px 2px rgba(11,31,58,0.04), 0 8px 24px -12px rgba(11,31,58,0.12)',
        lift: '0 18px 48px -18px rgba(11,31,58,0.28)',
        pop: '0 24px 64px -20px rgba(7,20,39,0.45)',
      },
      borderRadius: {
        '4xl': '2rem',
      },
      keyframes: {
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        pulseSoft: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.55' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.35s ease-out both',
        'fade-in': 'fade-in 0.2s ease-out both',
        'pulse-soft': 'pulseSoft 1.6s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
