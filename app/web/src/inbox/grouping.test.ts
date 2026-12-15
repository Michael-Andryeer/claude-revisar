import { describe, expect, it } from 'vitest'

import { inboxTask } from '../test/fixtures.ts'
import { branchLabel, flattenGroups, groupInbox, neighborTask, tasksForFilter } from './grouping.ts'

const tasks = [
  inboxTask({ sessionId: 'a', taskId: 3, project: 'api', branch: 'feat-limite', worktree: '/w/api-feat-limite' }),
  inboxTask({ sessionId: 'b', taskId: 1, project: 'web', branch: 'main' }),
  inboxTask({ sessionId: 'c', taskId: 2, project: 'api', branch: 'main' }),
  inboxTask({ sessionId: 'a', taskId: 2, project: 'api', branch: 'feat-limite', worktree: '/w/api-feat-limite' }),
  inboxTask({ sessionId: 'd', taskId: 1, project: 'api', branch: 'main', isAlive: false }),
  inboxTask({ sessionId: 'e', taskId: 4, project: 'web', branch: 'main', status: 'concluded', reviewed: 2 }),
  inboxTask({ sessionId: 'f', taskId: 5, project: 'web', branch: 'old', status: 'concluded', isAlive: false }),
]

describe('groupInbox', () => {
  it('groups pending tasks by project, then branch, keeping the server order', () => {
    const groups = groupInbox(tasks, 'pending')

    expect(groups.map(group => group.project)).toEqual(['api', 'web'])
    expect(groups[0]?.branches.map(branch => branch.label)).toEqual(['feat-limite', 'main'])
    expect(groups[0]?.branches[0]?.rows.map(row => row.key)).toEqual(['a/3', 'a/2'])
    expect(groups[0]?.branches[1]?.rows.map(row => row.key)).toEqual(['c/2', 'd/1'])
    expect(groups[1]?.branches[0]?.rows.map(row => row.key)).toEqual(['b/1'])
  })

  it('mutes the tasks of sessions that ended', () => {
    const rows = groupInbox(tasks, 'pending').flatMap(group => group.branches.flatMap(branch => branch.rows))

    expect(rows.filter(row => row.isMuted).map(row => row.key)).toEqual(['d/1'])
  })

  it('shows only concluded tasks of live sessions under Concluídas', () => {
    const groups = groupInbox(tasks, 'concluded')

    expect(flattenGroups(groups).map(task => `${task.sessionId}/${task.taskId}`)).toEqual(['e/4'])
  })

  it('keeps concluded tasks out of Pendentes', () => {
    expect(tasksForFilter(tasks, 'pending').some(task => task.status === 'concluded')).toBe(false)
  })

  it('separates worktrees of the same branch name', () => {
    const groups = groupInbox(
      [
        inboxTask({ sessionId: 'x', branch: null, worktree: '/w/api-hotfix' }),
        inboxTask({ sessionId: 'y', branch: null, worktree: null }),
      ],
      'pending',
    )

    expect(groups[0]?.branches.map(branch => branch.label)).toEqual(['api-hotfix', 'sem branch'])
  })
})

describe('branchLabel', () => {
  it('falls back from branch to worktree folder to "sem branch"', () => {
    expect(branchLabel({ branch: 'feat', worktree: '/w/x' })).toBe('feat')
    expect(branchLabel({ branch: null, worktree: '/w/feat-limite/' })).toBe('feat-limite')
    expect(branchLabel({ branch: null, worktree: null })).toBe('sem branch')
  })
})

describe('neighborTask', () => {
  const list = flattenGroups(groupInbox(tasks, 'pending'))

  it('moves to the next and previous task and stops at the ends', () => {
    expect(neighborTask(list, { sessionId: 'a', taskId: 3 }, 1)?.taskId).toBe(2)
    expect(neighborTask(list, { sessionId: 'a', taskId: 3 }, -1)?.sessionId).toBe('a')
    expect(neighborTask(list, { sessionId: 'b', taskId: 1 }, 1)?.sessionId).toBe('b')
  })

  it('starts from the first task when the current one is not in the list', () => {
    expect(neighborTask(list, { sessionId: 'zz', taskId: 9 }, 1)?.sessionId).toBe('a')
    expect(neighborTask([], null, 1)).toBeNull()
  })
})
