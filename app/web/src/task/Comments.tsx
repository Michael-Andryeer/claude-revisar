import { useState } from 'react'
import type { KeyboardEvent } from 'react'

import type { CommentSide, ReviewComment } from '../../../shared/contracts.ts'
import { Kbd } from '../Kbd.tsx'

export type ComposerTarget = { line?: number; side?: CommentSide }

export const commentPlace = (comment: ComposerTarget) =>
  comment.line === undefined
    ? 'arquivo'
    : comment.side === 'original'
      ? `linha ${comment.line} do original`
      : `linha ${comment.line}`

const sideRank = (comment: ReviewComment) => (comment.side === 'original' ? 0 : 1)

export const sortComments = (comments: readonly ReviewComment[]) =>
  [...comments].sort(
    (a, b) =>
      (a.line === undefined ? 0 : 1) - (b.line === undefined ? 0 : 1) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      sideRank(a) - sideRank(b) ||
      a.createdAt - b.createdAt,
  )

type CommentInputProps = {
  initial: string
  label: string
  saveLabel: string
  isBusy: boolean
  onSave: (text: string) => void
  onCancel: () => void
}

const CommentInput = ({ initial, label, saveLabel, isBusy, onSave, onCancel }: CommentInputProps) => {
  const [text, setText] = useState(initial)
  const isEmpty = text.trim() === ''

  const submit = () => {
    if (!isEmpty && !isBusy) {
      onSave(text.trim())
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      submit()
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <textarea
        data-composer=""
        aria-label={label}
        autoFocus
        rows={3}
        value={text}
        onChange={event => setText(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="O que o Claude deve rever aqui?"
        className="min-h-[72px] w-full resize-y rounded-md border border-rule bg-panel px-3 py-2 font-sans text-base text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25"
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={submit}
          disabled={isEmpty || isBusy}
          className="btn btn-primary"
        >
          {saveLabel}
          <Kbd tone="inverse">Ctrl ↵</Kbd>
        </button>
        <button type="button" onClick={onCancel} className="btn btn-quiet">
          Cancelar
          <Kbd>Esc</Kbd>
        </button>
      </div>
    </div>
  )
}

export type CommentsProps = {
  comments: readonly ReviewComment[]
  composer: ComposerTarget | null
  isReadOnly: boolean
  isBusy: boolean
  error: string | null
  onCompose: (target: ComposerTarget) => void
  onCancel: () => void
  onCreate: (target: ComposerTarget, text: string) => void
  onEdit: (id: string, text: string) => void
  onDelete: (id: string) => void
  onReveal: (comment: ReviewComment) => void
}

export const Comments = ({
  comments,
  composer,
  isReadOnly,
  isBusy,
  error,
  onCompose,
  onCancel,
  onCreate,
  onEdit,
  onDelete,
  onReveal,
}: CommentsProps) => {
  const [editing, setEditing] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const sorted = sortComments(comments)

  return (
    <section aria-label="Comentários do arquivo" className="flex min-h-0 flex-col">
      <header className="flex items-center gap-3 px-4 pb-2 pt-3">
        <h2 className="font-display text-sm text-ink">
          Comentários deste arquivo
          {comments.length > 0 && <span className="ml-1.5 font-mono text-xs text-note">{comments.length}</span>}
        </h2>
        {!isReadOnly && (
          <button type="button" className="btn btn-quiet ml-auto" onClick={() => onCompose({})}>
            Comentar arquivo
            <Kbd>⇧C</Kbd>
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
        {isReadOnly && (
          <p className="mb-2 rounded-md bg-sunken px-3 py-2 text-sm text-ink-2">
            A sessão que fez esta tarefa foi encerrada. Os comentários ficam só para leitura; use “Copiar texto” para
            levá-los a outra sessão.
          </p>
        )}

        {composer !== null && !isReadOnly && (
          <div className="mb-3 rounded-md border border-note/40 bg-note-soft/60 p-3">
            <p className="mb-2 font-mono text-xs text-note">Novo comentário · {commentPlace(composer)}</p>
            <CommentInput
              key={commentPlace(composer)}
              initial=""
              label={`Comentário: ${commentPlace(composer)}`}
              saveLabel="Salvar comentário"
              isBusy={isBusy}
              onSave={text => onCreate(composer, text)}
              onCancel={onCancel}
            />
          </div>
        )}

        {error !== null && (
          <p role="alert" className="mb-2 text-sm text-danger">
            {error}
          </p>
        )}

        {sorted.length === 0 && composer === null && !isReadOnly && (
          <p className="text-sm text-ink-3">
            Clique no número de uma linha (ou aperte <Kbd>c</Kbd>) para comentar a linha.
          </p>
        )}

        <ul className="flex flex-col gap-1.5">
          {sorted.map(comment => (
            <li key={comment.id} className="group rounded-md border-l-2 border-note bg-panel px-3 py-2 ring-1 ring-inset ring-rule">
              <div className="flex items-baseline gap-2">
                {comment.line === undefined ? (
                  <span className="font-mono text-xs text-note">arquivo</span>
                ) : (
                  <button
                    type="button"
                    className="font-mono text-xs text-note underline-offset-2 hover:underline"
                    onClick={() => onReveal(comment)}
                  >
                    {commentPlace(comment)}
                  </button>
                )}
                {!isReadOnly && editing !== comment.id && (
                  <span className="ml-auto flex gap-1 opacity-70 group-focus-within:opacity-100 group-hover:opacity-100">
                    <button type="button" className="btn-link" onClick={() => setEditing(comment.id)}>
                      Editar
                    </button>
                    {confirming === comment.id ? (
                      <button
                        type="button"
                        className="btn-link text-danger"
                        onClick={() => {
                          setConfirming(null)
                          onDelete(comment.id)
                        }}
                        onBlur={() => setConfirming(null)}
                      >
                        Confirmar exclusão
                      </button>
                    ) : (
                      <button type="button" className="btn-link" onClick={() => setConfirming(comment.id)}>
                        Apagar
                      </button>
                    )}
                  </span>
                )}
              </div>
              {editing === comment.id ? (
                <div className="mt-2">
                  <CommentInput
                    initial={comment.text}
                    label={`Editar comentário: ${commentPlace(comment)}`}
                    saveLabel="Salvar alteração"
                    isBusy={isBusy}
                    onSave={text => {
                      setEditing(null)
                      onEdit(comment.id, text)
                    }}
                    onCancel={() => setEditing(null)}
                  />
                </div>
              ) : (
                <p className="mt-0.5 whitespace-pre-wrap break-words text-base text-ink">{comment.text}</p>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
