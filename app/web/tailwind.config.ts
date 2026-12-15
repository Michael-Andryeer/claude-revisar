import type { Config } from 'tailwindcss'

const token = (name: string) => `rgb(var(--c-${name}) / <alpha-value>)`

const config: Config = {
  content: { relative: true, files: ['./index.html', './src/**/*.{ts,tsx}'] },
  theme: {
    extend: {
      colors: {
        paper: token('paper'),
        panel: token('panel'),
        sunken: token('sunken'),
        ink: token('ink'),
        'ink-2': token('ink-2'),
        'ink-3': token('ink-3'),
        rule: token('rule'),
        accent: token('accent'),
        'accent-ink': token('accent-ink'),
        'accent-soft': token('accent-soft'),
        note: token('note'),
        'note-soft': token('note-soft'),
        danger: token('danger'),
        ok: token('ok'),
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        display: ['var(--font-display)'],
        mono: ['var(--font-mono)'],
      },
      fontSize: {
        '2xs': ['10.5px', '14px'],
        xs: ['11.5px', '16px'],
        sm: ['12.5px', '18px'],
        base: ['13.5px', '20px'],
        lg: ['15px', '22px'],
      },
    },
  },
  plugins: [],
}

export default config
