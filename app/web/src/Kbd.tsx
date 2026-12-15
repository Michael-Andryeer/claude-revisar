import type { ReactNode } from 'react'

export const Kbd = ({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'inverse' }) => (
  <kbd
    className={[
      'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded px-1 font-mono text-2xs leading-none',
      tone === 'inverse' ? 'bg-accent-ink/15 text-accent-ink' : 'bg-sunken text-ink-2 ring-1 ring-inset ring-rule',
    ].join(' ')}
  >
    {children}
  </kbd>
)
