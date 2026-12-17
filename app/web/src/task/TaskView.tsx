import { useEffect, useMemo, useRef, useState } from 'react'

import { formatCommentsMessage, orderedFiles, taskLabel, taskName } from '../../../shared/contracts.ts'
import type { CommentSide, InboxTask, ReviewComment, TaskFile } from '../../../shared/contracts.ts'
import { ApiError, errorMessage } from '../api.ts'
import type { TaskRef } from '../api.ts'
import { copyText } from '../clipboard.ts'
import { formatWhen, splitPath } from '../format.ts'
import { Kbd } from '../Kbd.tsx'
import { useFileContents, useTaskActions, useTaskDetail } from '../queries.ts'
import { FileStrip } from '../ReviewStrip.tsx'
import type { StripCell } from '../ReviewStrip.tsx'
import { ShortcutHint } from '../ShortcutHint.tsx'
import { useShortcuts } from '../useShortcuts.ts'
import type { ComposerTarget } from './Comments.tsx'
import type { DiffViewHandle } from './DiffView.tsx'
import { useDiffMode } from './diffMode.ts'
import { FilePane } from './FilePane.tsx'
import { FileTags } from './FileTags.tsx'
import { overlapText } from './overlap.ts'

export type TaskViewProps = {
  taskRef: TaskRef
  path: string | null
  inboxTasks: readonly InboxTask[]
  onSelectPath: (path: string) => void
  onDiscarded: () => void
}

type Notice = { tone: 'ok' | 'error'; text: string }

const NO_FILES: TaskFile[] = []
const NO_COMMENTS: ReviewComment[] = []

export const nextUnreviewed = (files: readonly TaskFile[], fromPath: string): TaskFile | null => {
  const index = files.findIndex(file => file.path === fromPath)
  const rotated = index === -1 ? [...files] : [...files.slice(index + 1), ...files.slice(0, index)]

  return rotated.find(file => !file.isReviewed && !file.isUnchanged) ?? null
}

const defaultFile = (files: readonly TaskFile[]) =>
  files.find(file => !file.isReviewed && !file.isUnchanged) ?? files[0] ?? null

type FileRowProps = {
  file: TaskFile
  isCurrent: boolean
  isReadOnly: boolean
  comments: number
  overlap: string | null
  onSelect: () => void
  onToggle: () => void
}

const FileRow = ({ file, isCurrent, isReadOnly, comments, overlap, onSelect, onToggle }: FileRowProps) => {
  const { dir, name } = splitPath(file.displayPath)
  const isMuted = file.isUnchanged

  return (
    <li
      className={`relative flex items-start gap-2.5 py-1.5 pl-3.5 pr-3 ${isCurrent ? 'bg-accent-soft' : 'hover:bg-sunken/70'}`}
    >
      {isCurrent && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[3px] bg-accent" />}
      <input
        type="checkbox"
        className="check mt-[3px]"
        checked={file.isReviewed}
        disabled={isReadOnly || file.isUnchanged}
        onChange={onToggle}
        aria-label={`Revisado: ${file.displayPath}`}
      />
      <button
        type="button"
        onClick={onSelect}
        aria-current={isCurrent ? 'true' : undefined}
        className="min-w-0 flex-1 rounded-sm text-left"
      >
        <span className="flex items-baseline gap-1.5">
          {file.important === true && (
            <span className="text-accent" title="Arquivo importante">
              ★
            </span>
          )}
          <span className={`min-w-0 truncate font-mono text-sm ${isMuted ? 'text-ink-3' : 'text-ink'} ${file.isReviewed ? 'opacity-70' : ''}`}>
            {name}
          </span>
          {comments > 0 && (
            <span
              className="ml-auto inline-flex shrink-0 items-center gap-1 font-mono text-2xs text-note"
              title={comments === 1 ? '1 comentário' : `${comments} comentários`}
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-[1px] bg-note" />
              {comments}
            </span>
          )}
        </span>
        {dir !== '' && <span className="block truncate font-mono text-2xs text-ink-3">{dir}</span>}
        {file.note !== undefined && file.note !== '' && (
          <span className="mt-0.5 line-clamp-2 block text-sm text-ink-2">{file.note}</span>
        )}
        <span className="mt-0.5 block empty:hidden">
          <FileTags file={file} />
        </span>
        {overlap !== null && <span className="mt-0.5 block text-xs text-danger">{overlap}</span>}
      </button>
    </li>
  )
}

export const TaskView = ({ taskRef, path, inboxTasks, onSelectPath, onDiscarded }: TaskViewProps) => {
  const detailQuery = useTaskDetail(taskRef)
  const detail = detailQuery.data
  const actions = useTaskActions(taskRef)
  const [mode, setMode] = useDiffMode()
  const [composer, setComposer] = useState<ComposerTarget | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [commentError, setCommentError] = useState<string | null>(null)
  const [sentAt, setSentAt] = useState<number | null>(null)
  const [isDelivered, setDelivered] = useState(false)
  const [isConfirmingDiscard, setConfirmingDiscard] = useState(false)
  const diffRef = useRef<DiffViewHandle>(null)

  const files = useMemo(() => orderedFiles(detail?.files ?? NO_FILES), [detail?.files])
  const current = files.find(file => file.path === path) ?? null
  const contents = useFileContents(taskRef, current?.path ?? null)
  const comments = detail?.comments ?? NO_COMMENTS
  const fileComments = useMemo(
    () => comments.filter(comment => comment.path === current?.path),
    [comments, current?.path],
  )
  const counts = useMemo(() => {
    const byPath = new Map<string, number>()
    comments.forEach(comment => byPath.set(comment.path, (byPath.get(comment.path) ?? 0) + 1))

    return byPath
  }, [comments])
  const isAlive = detail?.isAlive ?? false
  const isReadOnly = detail !== undefined && !isAlive
  const canSend = isAlive && comments.length > 0 && !actions.send.isPending
  const hasDiff = contents.data !== undefined && !('error' in contents.data)

  useEffect(() => {
    if (files.length === 0 || (path !== null && files.some(file => file.path === path))) {
      return
    }
    const first = defaultFile(files)
    if (first !== null) {
      onSelectPath(first.path)
    }
  }, [files, path, onSelectPath])

  useEffect(() => {
    setComposer(null)
    setCommentError(null)
  }, [current?.path])

  useEffect(() => {
    if (sentAt !== null && !isDelivered && detail?.undelivered === 0 && detailQuery.dataUpdatedAt > sentAt) {
      setDelivered(true)
    }
  }, [sentAt, isDelivered, detail?.undelivered, detailQuery.dataUpdatedAt])

  const fail = (error: unknown) => setNotice({ tone: 'error', text: errorMessage(error) })

  const toggleReviewed = (file: TaskFile, shouldAdvance: boolean) => {
    if (isReadOnly || file.isUnchanged) {
      return
    }
    const reviewed = !file.isReviewed
    actions.setReviewed.mutate({ path: file.path, reviewed }, { onError: fail })
    if (reviewed && shouldAdvance && file.path === current?.path) {
      const next = nextUnreviewed(files, file.path)
      if (next !== null) {
        onSelectPath(next.path)
      }
    }
  }

  const step = (offset: 1 | -1) => {
    const index = files.findIndex(file => file.path === current?.path)
    const next = files[Math.min(files.length - 1, Math.max(0, index + offset))]
    if (next !== undefined) {
      onSelectPath(next.path)
    }
  }

  const commentLine = () => {
    const cursor = hasDiff ? (diffRef.current?.cursor() ?? null) : null
    setComposer(cursor === null ? {} : { line: cursor.line, side: cursor.side })
  }

  const send = () => {
    if (!canSend) {
      return
    }
    setNotice(null)
    actions.send.mutate(undefined, {
      onSuccess: () => {
        setSentAt(Date.now())
        setDelivered(false)
      },
      onError: fail,
    })
  }

  const copy = async () => {
    if (detail === undefined) {
      return
    }
    const isCopied = await copyText(formatCommentsMessage(detail, detail.comments))
    setNotice(
      isCopied
        ? { tone: 'ok', text: 'Texto dos comentários copiado. Cole numa sessão ativa do Claude Code.' }
        : { tone: 'error', text: 'Não deu para copiar o texto dos comentários.' },
    )
  }

  const discard = () => {
    if (!isConfirmingDiscard) {
      setConfirmingDiscard(true)
      return
    }
    actions.discard.mutate(undefined, {
      onSuccess: onDiscarded,
      onError: error => {
        setConfirmingDiscard(false)
        fail(error)
      },
    })
  }

  const closeComposer = () => {
    setComposer(null)
    diffRef.current?.focus()
  }

  const createComment = (target: ComposerTarget, text: string) => {
    if (current === null) {
      return
    }
    setCommentError(null)
    actions.addComment.mutate(
      { path: current.path, ...target, text },
      { onSuccess: closeComposer, onError: error => setCommentError(errorMessage(error)) },
    )
  }

  const canComment = current !== null && detail !== undefined && isAlive

  useShortcuts({
    'next-file': () => step(1),
    'prev-file': () => step(-1),
    'next-change': () => diffRef.current?.goToChange('next'),
    'prev-change': () => diffRef.current?.goToChange('previous'),
    'toggle-reviewed': current !== null && isAlive ? () => toggleReviewed(current, true) : undefined,
    'comment-line': canComment ? commentLine : undefined,
    'comment-file': canComment ? () => setComposer({}) : undefined,
    'toggle-mode': () => setMode(mode === 'split' ? 'unified' : 'split'),
    send: canSend ? send : undefined,
  })

  if (detail === undefined) {
    const isGone = detailQuery.error instanceof ApiError && detailQuery.error.status === 404

    return (
      <>
        <section aria-label="Tarefa" className="border-r border-rule bg-paper p-4 text-sm text-ink-2">
          {detailQuery.isError
            ? isGone
              ? 'Esta tarefa não está mais na caixa de entrada.'
              : errorMessage(detailQuery.error)
            : 'Carregando a tarefa…'}
        </section>
        <main className="bg-panel" />
      </>
    )
  }

  const cells: StripCell[] = files.map(file => ({
    key: file.path,
    state: file.isUnchanged ? 'unchanged' : file.isReviewed ? 'reviewed' : 'pending',
    isImportant: file.important === true,
    isCurrent: file.path === current?.path,
    label: file.displayPath,
  }))

  return (
    <>
      <section aria-label="Tarefa" className="flex min-h-0 min-w-0 flex-col border-r border-rule bg-paper">
        <header className="flex flex-col gap-3 border-b border-rule px-4 pb-3 pt-4">
          <div>
            <h2 className="font-display text-lg text-ink">{taskName(detail)}</h2>
            {detail.title !== undefined && <p className="mt-0.5 font-mono text-xs text-ink-2">{taskLabel(detail)}</p>}
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ink-2">
              <span>fechada {formatWhen(detail.closedAt)}</span>
              {detail.artifactUrl !== '' && (
                <a href={detail.artifactUrl} target="_blank" rel="noreferrer" className="link">
                  Abrir resumo ↗
                </a>
              )}
              {detail.link !== undefined && (
                <a href={detail.link} target="_blank" rel="noreferrer" className="link">
                  Abrir PR ↗
                </a>
              )}
              {!isAlive && <span className="chip">sessão encerrada</span>}
            </p>
          </div>

          <div className="flex items-end gap-3">
            <FileStrip cells={cells} onSelect={onSelectPath} />
            <span className="ml-auto shrink-0 font-mono text-xs text-ink-2">
              {detail.reviewed}/{detail.total} revisados
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isAlive ? (
              comments.length > 0 ? (
                <button type="button" className="btn btn-primary" onClick={send} disabled={actions.send.isPending}>
                  Enviar comentários ({comments.length})
                  <Kbd tone="inverse">Ctrl ↵</Kbd>
                </button>
              ) : (
                <span className="text-xs text-ink-3">Nenhum comentário para enviar.</span>
              )
            ) : (
              <>
                <button type="button" className="btn btn-secondary" onClick={copy} disabled={comments.length === 0}>
                  Copiar texto
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={discard}
                  onBlur={() => setConfirmingDiscard(false)}
                  disabled={actions.discard.isPending}
                >
                  {isConfirmingDiscard ? 'Confirmar descarte' : 'Descartar tarefa'}
                </button>
              </>
            )}
            {detail.undelivered > 0 && <span className="chip chip-live">enviando…</span>}
            {detail.undelivered === 0 && isDelivered && <span className="chip chip-ok">entregue à sessão</span>}
          </div>

          {notice !== null && (
            <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`text-xs ${notice.tone === 'error' ? 'text-danger' : 'text-ok'}`}>
              {notice.text}
            </p>
          )}
        </header>

        <ol aria-label="Arquivos da tarefa" className="min-h-0 flex-1 overflow-y-auto py-1">
          {files.map(file => (
            <FileRow
              key={file.path}
              file={file}
              isCurrent={file.path === current?.path}
              isReadOnly={isReadOnly}
              comments={counts.get(file.path) ?? 0}
              overlap={file.overlaps.length > 0 ? overlapText(file.overlaps, inboxTasks) : null}
              onSelect={() => onSelectPath(file.path)}
              onToggle={() => toggleReviewed(file, false)}
            />
          ))}
        </ol>
      </section>

      <main className="flex min-h-0 min-w-0 flex-col bg-panel">
        {current === null ? (
          <ShortcutHint title="Escolha um arquivo na lista para ver o diff." />
        ) : (
          <FilePane
            file={current}
            contents={contents.data}
            contentsError={contents.isError ? errorMessage(contents.error) : null}
            mode={mode}
            comments={fileComments}
            composer={composer}
            isReadOnly={isReadOnly}
            isBusy={actions.addComment.isPending || actions.editComment.isPending}
            commentError={commentError}
            diffRef={diffRef}
            onMode={setMode}
            onToggleReviewed={() => toggleReviewed(current, true)}
            onChange={direction => diffRef.current?.goToChange(direction)}
            onLineClick={(line: number, side: CommentSide) => setComposer({ line, side })}
            onCompose={setComposer}
            onCancel={closeComposer}
            onCreate={createComment}
            onEdit={(id, text) =>
              actions.editComment.mutate({ id, text }, { onError: error => setCommentError(errorMessage(error)) })
            }
            onDelete={id =>
              actions.deleteComment.mutate(id, { onError: error => setCommentError(errorMessage(error)) })
            }
            onReveal={comment =>
              comment.line !== undefined && diffRef.current?.reveal(comment.line, comment.side ?? 'final')
            }
          />
        )}
      </main>
    </>
  )
}
