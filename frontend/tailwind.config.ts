import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          forest: '#18330C',
          olive: '#5D7C39',
          sage: '#7EA467',
          stone: '#889491',
          mist: '#B2B9B5',
        },
      },
      fontFamily: {
        sans: ['Manrope', 'Noto Sans Devanagari', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
} satisfies Config
