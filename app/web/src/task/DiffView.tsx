import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'

import type { CommentSide, FileContents, ReviewComment } from '../../../shared/contracts.ts'
import { pickChange } from './changes.ts'
import type { DiffMode } from './diffMode.ts'
import { EDITOR_FONT, currentTheme, followColorScheme, languageOrPlain, monaco } from './monaco.ts'

export type DiffViewHandle = {
  goToChange: (direction: 'next' | 'previous') => void
  cursor: () => { line: number; side: CommentSide } | null
  reveal: (line: number, side: CommentSide) => void
  focus: () => void
}

export type DiffViewProps = {
  contents: FileContents | undefined
  mode: DiffMode
  comments: readonly ReviewComment[]
  canComment: boolean
  onLineClick: (line: number, side: CommentSide) => void
  onNarrowChange?: (isNarrow: boolean) => void
}

const INLINE_BREAKPOINT = 640

type CodeEditor = monaco.editor.ICodeEditor

type SideState = {
  editor: CodeEditor
  side: CommentSide
  zones: string[]
  width: number
  marks: monaco.editor.IEditorDecorationsCollection
  hover: monaco.editor.IEditorDecorationsCollection
  hoverLine: number | null
}

const GUTTER_TARGETS = new Set<monaco.editor.MouseTargetType>([
  monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN,
  monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS,
])

const sideOf = (comment: ReviewComment): CommentSide => comment.side ?? 'final'

const linesWithComments = (comments: readonly ReviewComment[], side: CommentSide) => {
  const byLine = new Map<number, ReviewComment[]>()
  for (const comment of comments) {
    if (comment.line === undefined || sideOf(comment) !== side) {
      continue
    }
    byLine.set(comment.line, [...(byLine.get(comment.line) ?? []), comment])
  }

  return byLine
}

const zoneNode = (comments: readonly ReviewComment[], maxWidth: number) => {
  const node = document.createElement('div')
  node.className = 'revisar-zone'
  for (const comment of comments) {
    const card = document.createElement('div')
    card.className = 'revisar-zone-card'
    card.style.maxWidth = `${maxWidth}px`
    const label = document.createElement('div')
    label.className = 'revisar-zone-label'
    label.textContent = comment.side === 'original' ? `linha ${comment.line} do original` : `linha ${comment.line}`
    const text = document.createElement('div')
    text.className = 'revisar-zone-text'
    text.textContent = comment.text
    card.append(label, text)
    node.append(card)
  }

  return node
}

const measure = (editor: CodeEditor, node: HTMLElement, width: number) => {
  const host = editor.getDomNode()
  if (host === null || width <= 0) {
    return 48
  }
  Object.assign(node.style, { position: 'absolute', visibility: 'hidden', width: `${width}px`, top: '0', left: '0' })
  host.append(node)
  const height = node.offsetHeight
  node.remove()
  Object.assign(node.style, { position: '', visibility: '', width: '', top: '', left: '' })

  return Math.max(height, 32)
}

const paintComments = (state: SideState, comments: readonly ReviewComment[]) => {
  const { editor } = state
  const model = editor.getModel()
  const byLine = model === null ? new Map<number, ReviewComment[]>() : linesWithComments(comments, state.side)
  const lastLine = model?.getLineCount() ?? 1
  const width = editor.getLayoutInfo().contentWidth
  const zones = [...byLine].map(([line, items]) => {
    const domNode = zoneNode(items, Math.max(240, Math.min(760, width - 40)))

    return { afterLineNumber: Math.min(line, lastLine), domNode, heightInPx: measure(editor, domNode, width) }
  })
  editor.changeViewZones(accessor => {
    state.zones.forEach(id => accessor.removeZone(id))
    state.zones = zones.map(zone => accessor.addZone(zone))
  })
  state.width = width
  state.marks.set(
    [...byLine].map(([line, items]) => ({
      range: new monaco.Range(Math.min(line, lastLine), 1, Math.min(line, lastLine), 1),
      options: {
        glyphMarginClassName: 'revisar-glyph-comment',
        glyphMarginHoverMessage: { value: items.map(item => item.text).join('\n\n---\n\n') },
      },
    })),
  )
}

const messageFor = (contents: FileContents | undefined) => {
  if (contents === undefined) {
    return { title: 'Carregando o arquivo…', detail: '' }
  }
  if ('error' in contents) {
    return contents.error === 'too-large'
      ? { title: 'Arquivo grande demais para mostrar', detail: 'O diff só é exibido para arquivos de até 4 MiB.' }
      : { title: 'Não deu para ler o arquivo', detail: 'Ele pode ter sido movido, apagado ou não ser texto.' }
  }

  return null
}

export const DiffView = forwardRef<DiffViewHandle, DiffViewProps>(
  ({ contents, mode, comments, canComment, onLineClick, onNarrowChange }, ref) => {
    const hostRef = useRef<HTMLDivElement>(null)
    const diffRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null)
    const sidesRef = useRef<SideState[]>([])
    const lastSide = useRef<CommentSide>('final')
    const pendingReveal = useRef(false)
    const isNarrow = useRef(false)
    const latest = useRef({ comments, canComment, onLineClick, onNarrowChange, mode })
    latest.current = { comments, canComment, onLineClick, onNarrowChange, mode }

    const isSideBySide = () => latest.current.mode === 'split' && !isNarrow.current

    useEffect(() => {
      const host = hostRef.current
      if (host === null) {
        return
      }
      const diff = monaco.editor.createDiffEditor(host, {
        readOnly: true,
        originalEditable: false,
        renderSideBySide: latest.current.mode === 'split',
        renderSideBySideInlineBreakpoint: INLINE_BREAKPOINT,
        useInlineViewWhenSpaceIsLimited: true,
        automaticLayout: true,
        glyphMargin: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        ignoreTrimWhitespace: false,
        renderOverviewRuler: true,
        renderMarginRevertIcon: false,
        folding: false,
        lineNumbersMinChars: 4,
        fontFamily: EDITOR_FONT,
        fontSize: 13,
        lineHeight: 20,
        fontLigatures: false,
        padding: { top: 6, bottom: 6 },
        theme: currentTheme(),
      })
      diffRef.current = diff
      const stopTheme = followColorScheme()
      const sideState = (editor: CodeEditor, side: CommentSide): SideState => ({
        editor,
        side,
        zones: [],
        width: 0,
        marks: editor.createDecorationsCollection(),
        hover: editor.createDecorationsCollection(),
        hoverLine: null,
      })
      const sides = [sideState(diff.getOriginalEditor(), 'original'), sideState(diff.getModifiedEditor(), 'final')]
      sidesRef.current = sides

      const subscriptions = sides.flatMap(state => [
        state.editor.onDidFocusEditorText(() => {
          lastSide.current = state.side
        }),
        state.editor.onMouseMove(event => {
          const line = event.target.position?.lineNumber ?? null
          const next = latest.current.canComment && GUTTER_TARGETS.has(event.target.type) ? line : null
          if (next === state.hoverLine) {
            return
          }
          state.hoverLine = next
          state.hover.set(
            next === null
              ? []
              : [{ range: new monaco.Range(next, 1, next, 1), options: { glyphMarginClassName: 'revisar-glyph-add' } }],
          )
        }),
        state.editor.onMouseLeave(() => {
          state.hoverLine = null
          state.hover.clear()
        }),
        state.editor.onMouseDown(event => {
          const line = event.target.position?.lineNumber
          if (line === undefined || !latest.current.canComment || !GUTTER_TARGETS.has(event.target.type)) {
            return
          }
          lastSide.current = state.side
          latest.current.onLineClick(line, state.side)
        }),
        state.editor.onDidLayoutChange(info => {
          if (Math.abs(info.contentWidth - state.width) > 8) {
            paintComments(state, latest.current.comments)
          }
        }),
      ])

      subscriptions.push(
        diff.onDidUpdateDiff(() => {
          if (!pendingReveal.current) {
            return
          }
          pendingReveal.current = false
          const first = diff.getLineChanges()?.[0]
          if (first === undefined) {
            return
          }
          const line = Math.max(1, first.modifiedStartLineNumber)
          diff.getModifiedEditor().setPosition({ lineNumber: line, column: 1 })
          diff.getModifiedEditor().revealLineInCenterIfOutsideViewport(line)
        }),
      )

      return () => {
        subscriptions.forEach(subscription => subscription.dispose())
        stopTheme()
        diffRef.current = null
        sidesRef.current = []
        diff.dispose()
      }
    }, [])

    useEffect(() => {
      diffRef.current?.updateOptions({ renderSideBySide: mode === 'split' })
    }, [mode])

    useEffect(() => {
      const host = hostRef.current
      if (host === null || typeof ResizeObserver === 'undefined') {
        return
      }
      const observer = new ResizeObserver(([entry]) => {
        const next = (entry?.contentRect.width ?? 0) < INLINE_BREAKPOINT
        if (next !== isNarrow.current) {
          isNarrow.current = next
          latest.current.onNarrowChange?.(next)
        }
      })
      observer.observe(host)

      return () => observer.disconnect()
    }, [])

    useEffect(() => {
      const diff = diffRef.current
      if (diff === null || contents === undefined || 'error' in contents) {
        return
      }
      const language = languageOrPlain(contents.language)
      const original = monaco.editor.createModel(contents.original, language)
      const modified = monaco.editor.createModel(contents.final, language)
      pendingReveal.current = true
      lastSide.current = 'final'
      diff.setModel({ original, modified })

      return () => {
        diffRef.current?.setModel(null)
        original.dispose()
        modified.dispose()
      }
    }, [contents])

    useEffect(() => {
      sidesRef.current.forEach(state => paintComments(state, comments))
    }, [comments, contents, mode])

    useImperativeHandle(
      ref,
      () => ({
        goToChange: direction => {
          const diff = diffRef.current
          const changes = diff?.getLineChanges() ?? []
          if (diff === null || diff.getModel() === null) {
            return
          }
          const modifiedEditor = diff.getModifiedEditor()
          const current = modifiedEditor.getPosition()?.lineNumber ?? 0
          const target = pickChange(changes, current, direction)
          if (target === null) {
            return
          }
          modifiedEditor.setPosition({ lineNumber: target.anchor, column: 1 })
          modifiedEditor.revealLineInCenter(target.anchor)
          if (target.isDeletion && isSideBySide()) {
            diff.getOriginalEditor().setPosition({ lineNumber: target.originalLine, column: 1 })
            lastSide.current = 'original'
            return
          }
          lastSide.current = 'final'
        },
        cursor: () => {
          const diff = diffRef.current
          if (diff === null || diff.getModel() === null) {
            return null
          }
          const side = isSideBySide() ? lastSide.current : 'final'
          const editor = side === 'original' ? diff.getOriginalEditor() : diff.getModifiedEditor()
          const position = editor.getPosition()

          return position === null ? null : { line: position.lineNumber, side }
        },
        reveal: (line, side) => {
          const diff = diffRef.current
          if (diff === null || diff.getModel() === null) {
            return
          }
          const useOriginal = side === 'original' && isSideBySide()
          const editor = useOriginal ? diff.getOriginalEditor() : diff.getModifiedEditor()
          editor.setPosition({ lineNumber: line, column: 1 })
          editor.revealLineInCenter(line)
          lastSide.current = useOriginal ? 'original' : 'final'
        },
        focus: () => {
          const diff = diffRef.current
          const side = isSideBySide() ? lastSide.current : 'final'
          const editor = side === 'original' ? diff?.getOriginalEditor() : diff?.getModifiedEditor()
          editor?.focus()
        },
      }),
      [],
    )

    const message = messageFor(contents)

    return (
      <div className="relative h-full min-h-0 w-full">
        <div ref={hostRef} className={`absolute inset-0 ${message === null ? '' : 'invisible'}`} />
        {message !== null && (
          <div className="absolute inset-0 grid place-items-center p-8 text-center">
            <div className="max-w-sm">
              <p className="font-display text-lg text-ink">{message.title}</p>
              {message.detail !== '' && <p className="mt-1 text-sm text-ink-2">{message.detail}</p>}
            </div>
          </div>
        )}
      </div>
    )
  },
)

DiffView.displayName = 'DiffView'
