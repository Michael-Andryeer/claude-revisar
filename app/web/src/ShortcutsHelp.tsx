import { useEffect, useRef } from 'react'

import { Kbd } from './Kbd.tsx'
import { SHORTCUTS } from './useShortcuts.ts'

export const ShortcutsHelp = ({ onClose }: { onClose: () => void }) => {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const previous = document.activeElement
    closeRef.current?.focus()

    return () => {
      if (previous instanceof HTMLElement) {
        previous.focus()
      }
    }
  }, [])

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-6" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="atalhos-titulo"
        className="w-full max-w-md rounded-lg bg-panel p-5 shadow-xl ring-1 ring-rule"
        onMouseDown={event => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center">
          <h2 id="atalhos-titulo" className="font-display text-lg text-ink">
            Atalhos de teclado
          </h2>
          <button ref={closeRef} type="button" className="btn btn-quiet ml-auto" onClick={onClose}>
            Fechar
            <Kbd>Esc</Kbd>
          </button>
        </div>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2">
          {SHORTCUTS.map(item => (
            <div key={item.label} className="contents">
              <dt className="flex gap-1">
                {item.keys.map(key => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </dt>
              <dd className="text-sm text-ink-2">{item.label}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-ink-3">
          Os atalhos não valem dentro da caixa de comentário: lá, Ctrl+Enter salva e Esc cancela.
        </p>
      </div>
    </div>
  )
}
