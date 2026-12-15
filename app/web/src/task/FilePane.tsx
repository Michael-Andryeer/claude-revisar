import { useState } from 'react'
import type { Ref } from 'react'

import type { CommentSide, FileContents, ReviewComment, TaskFile } from '../../../shared/contracts.ts'
import { Kbd } from '../Kbd.tsx'
import { splitPath } from '../format.ts'
import { Comments } from './Comments.tsx'
import type { ComposerTarget } from './Comments.tsx'
import { DiffView } from './DiffView.tsx'
import type { DiffViewHandle } from './DiffView.tsx'
import type { DiffMode } from './diffMode.ts'
import { FileTags } from './FileTags.tsx'

export type FilePaneProps = {
  file: TaskFile
  contents: FileContents | undefined
  contentsError: string | null
  mode: DiffMode
  comments: readonly ReviewComment[]
  composer: ComposerTarget | null
  isReadOnly: boolean
  isBusy: boolean
  commentError: string | null
  diffRef: Ref<DiffViewHandle>
  onMode: (mode: DiffMode) => void
  onToggleReviewed: () => void
  onChange: (direction: 'next' | 'previous') => void
  onLineClick: (line: number, side: CommentSide) => void
  onCompose: (target: ComposerTarget) => void
  onCancel: () => void
  onCreate: (target: ComposerTarget, text: string) => void
  onEdit: (id: string, text: string) => void
  onDelete: (id: string) => void
  onReveal: (comment: ReviewComment) => void
}

const modes: { id: DiffMode; label: string }[] = [
  { id: 'split', label: 'Lado a lado' },
  { id: 'unified', label: 'Unificado' },
]

export const FilePane = (props: FilePaneProps) => {
  const { file, contents, contentsError, mode, isReadOnly } = props
  const [isNarrow, setNarrow] = useState(false)
  const { dir, name } = splitPath(file.displayPath)
  const errorContents: FileContents | undefined =
    contentsError === null ? contents : { error: 'unreadable' }

  return (
    <section aria-label="Diff do arquivo" className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-rule px-4 py-2.5">
        <h2 className="min-w-[12rem] flex-1 truncate font-mono text-sm" title={file.displayPath}>
          <span className="text-ink-3">{dir}</span>
          <span className="font-semibold text-ink">{name}</span>
        </h2>
        <FileTags file={file} />
        <label
          className={`flex items-center gap-2 rounded-md px-2 py-1 text-sm ${isReadOnly || file.isUnchanged ? 'text-ink-3' : 'cursor-pointer text-ink-2 hover:bg-sunken'}`}
        >
          <input
            type="checkbox"
            className="check"
            checked={file.isReviewed}
            disabled={isReadOnly || file.isUnchanged}
            onChange={props.onToggleReviewed}
          />
          Revisado
          <Kbd>r</Kbd>
        </label>
        <div role="group" aria-label="Modo do diff" className="flex items-center rounded-md bg-sunken p-0.5 ring-1 ring-inset ring-rule">
          {modes.map(item => (
            <button
              key={item.id}
              type="button"
              aria-pressed={mode === item.id}
              onClick={() => props.onMode(item.id)}
              className={`rounded-[5px] px-2.5 py-0.5 text-sm ${mode === item.id ? 'bg-panel text-ink shadow-sm ring-1 ring-rule' : 'text-ink-2 hover:text-ink'}`}
            >
              {item.label}
            </button>
          ))}
          <span className="px-1.5">
            <Kbd>v</Kbd>
          </span>
        </div>
        {isNarrow && mode === 'split' && (
          <span className="text-2xs text-ink-3" title="O lado a lado volta quando a área do diff tiver 640 px ou mais">
            sem largura para lado a lado
          </span>
        )}
        <div className="flex items-center gap-1">
          <button type="button" className="btn btn-quiet" onClick={() => props.onChange('previous')} title="Mudança anterior ([)">
            <Kbd>[</Kbd>
          </button>
          <span className="text-xs text-ink-3">mudança</span>
          <button type="button" className="btn btn-quiet" onClick={() => props.onChange('next')} title="Próxima mudança (])">
            <Kbd>]</Kbd>
          </button>
        </div>
      </header>

      {file.note !== undefined && file.note !== '' && (
        <p className="border-b border-rule bg-accent-soft/50 px-4 py-1.5 text-sm text-ink-2">
          <span className="mr-1.5 text-accent">★</span>
          {file.note}
        </p>
      )}

      <div className="min-h-0 flex-1">
        <DiffView
          ref={props.diffRef}
          contents={errorContents}
          mode={mode}
          comments={props.comments}
          canComment={!isReadOnly}
          onLineClick={props.onLineClick}
          onNarrowChange={setNarrow}
        />
      </div>

      <div className="flex max-h-[42%] min-h-[96px] flex-col border-t border-rule bg-paper">
        <Comments
          comments={props.comments}
          composer={props.composer}
          isReadOnly={isReadOnly}
          isBusy={props.isBusy}
          error={props.commentError}
          onCompose={props.onCompose}
          onCancel={props.onCancel}
          onCreate={props.onCreate}
          onEdit={props.onEdit}
          onDelete={props.onDelete}
          onReveal={props.onReveal}
        />
      </div>
    </section>
  )
}
