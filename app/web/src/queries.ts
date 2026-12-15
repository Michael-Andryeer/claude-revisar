import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type { CommentDraft, ReviewComment, TaskDetail } from '../../shared/contracts.ts'
import { api } from './api.ts'
import type { TaskRef } from './api.ts'

export const POLL_MS = 2000

export const queryKeys = {
  inbox: ['inbox'] as const,
  task: (ref: TaskRef) => ['task', ref.sessionId, ref.taskId] as const,
  file: (ref: TaskRef, path: string) => ['file', ref.sessionId, ref.taskId, path] as const,
}

export const useInbox = (enabled: boolean) =>
  useQuery({ queryKey: queryKeys.inbox, queryFn: api.inbox, refetchInterval: POLL_MS, enabled })

export const useTaskDetail = (ref: TaskRef) =>
  useQuery({ queryKey: queryKeys.task(ref), queryFn: () => api.task(ref), refetchInterval: POLL_MS })

export const useFileContents = (ref: TaskRef, path: string | null) =>
  useQuery({
    queryKey: queryKeys.file(ref, path ?? ''),
    queryFn: () => api.file(ref, path ?? ''),
    enabled: path !== null,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
  })

export const applyReviewed = (detail: TaskDetail, path: string, reviewed: boolean): TaskDetail => {
  const files = detail.files.map(file => (file.path === path ? { ...file, isReviewed: reviewed } : file))
  const counted = files.filter(file => !file.isUnchanged)
  const done = counted.filter(file => file.isReviewed).length

  return { ...detail, files, reviewed: done, status: done === counted.length ? 'concluded' : 'pending' }
}

const withComments = (detail: TaskDetail, comments: ReviewComment[]): TaskDetail => ({
  ...detail,
  comments,
})

export const useTaskActions = (ref: TaskRef) => {
  const client = useQueryClient()
  const key = queryKeys.task(ref)

  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: key }),
      client.invalidateQueries({ queryKey: queryKeys.inbox }),
    ])

  const patchDetail = (change: (detail: TaskDetail) => TaskDetail) => {
    const current = client.getQueryData<TaskDetail>(key)
    if (current !== undefined) {
      client.setQueryData(key, change(current))
    }

    return current
  }

  const setReviewed = useMutation({
    mutationFn: ({ path, reviewed }: { path: string; reviewed: boolean }) => api.setReviewed(ref, path, reviewed),
    onMutate: async ({ path, reviewed }) => {
      await client.cancelQueries({ queryKey: key })

      return { previous: patchDetail(detail => applyReviewed(detail, path, reviewed)) }
    },
    onError: (_error, _vars, context) => {
      if (context?.previous !== undefined) {
        client.setQueryData(key, context.previous)
      }
    },
    onSettled: refresh,
  })

  const addComment = useMutation({
    mutationFn: (draft: CommentDraft) => api.addComment(ref, draft),
    onSuccess: comment => {
      patchDetail(detail => withComments(detail, [...detail.comments, comment]))
    },
    onSettled: refresh,
  })

  const editComment = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) => api.editComment(ref, id, text),
    onSuccess: comment => {
      patchDetail(detail =>
        withComments(
          detail,
          detail.comments.map(item => (item.id === comment.id ? comment : item)),
        ),
      )
    },
    onSettled: refresh,
  })

  const deleteComment = useMutation({
    mutationFn: (id: string) => api.deleteComment(ref, id),
    onSuccess: (_result, id) => {
      patchDetail(detail =>
        withComments(
          detail,
          detail.comments.filter(item => item.id !== id),
        ),
      )
    },
    onSettled: refresh,
  })

  const send = useMutation({
    mutationFn: () => api.send(ref),
    onSuccess: () => {
      patchDetail(detail => ({ ...detail, comments: [], undelivered: detail.undelivered + 1 }))
    },
    onSettled: refresh,
  })

  const discard = useMutation({ mutationFn: () => api.discard(ref), onSettled: refresh })

  return { setReviewed, addComment, editComment, deleteComment, send, discard }
}
