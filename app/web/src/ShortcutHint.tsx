import { Kbd } from './Kbd.tsx'

const MAIN: { keys: string[]; label: string }[] = [
  { keys: ['j', 'k'], label: 'arquivo seguinte / anterior' },
  { keys: [']', '['], label: 'mudança seguinte / anterior' },
  { keys: ['r'], label: 'marca revisado e avança' },
  { keys: ['c'], label: 'comenta a linha do cursor' },
  { keys: ['?'], label: 'todos os atalhos' },
]

export const ShortcutHint = ({ title }: { title: string }) => (
  <div className="grid h-full place-items-center p-8">
    <div className="max-w-sm">
      <p className="font-display text-lg text-ink">{title}</p>
      <ul className="mt-4 flex flex-col gap-2">
        {MAIN.map(item => (
          <li key={item.label} className="flex items-center gap-3 text-sm text-ink-2">
            <span className="flex w-16 shrink-0 gap-1">
              {item.keys.map(key => (
                <Kbd key={key}>{key}</Kbd>
              ))}
            </span>
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  </div>
)
