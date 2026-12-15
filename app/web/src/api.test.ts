// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TOKEN_HEADER } from '../../shared/contracts.ts'
import { ApiError, api, getToken, isUnauthorized, parseHash, readLocation } from './api.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('parseHash', () => {
  it('reads token, session and task', () => {
    expect(parseHash('#token=abc&session=s-1&task=3')).toEqual({ token: 'abc', task: { sessionId: 's-1', taskId: 3 } })
  })

  it('ignores an incomplete task reference', () => {
    expect(parseHash('#session=s-1')).toEqual({ token: null, task: null })
    expect(parseHash('#session=s-1&task=zero')).toEqual({ token: null, task: null })
  })
})

describe('readLocation', () => {
  it('keeps the token in the session and drops it from the URL', () => {
    window.history.replaceState(null, '', '/#token=abc&session=s-1&task=3')

    expect(readLocation()).toEqual({ sessionId: 's-1', taskId: 3 })
    expect(window.location.hash).toBe('#session=s-1&task=3')
    expect(getToken()).toBe('abc')
    expect(sessionStorage.getItem('revisar:token')).toBe('abc')
  })
})

describe('api', () => {
  it('sends the token header and encodes the file path', async () => {
    window.history.replaceState(null, '', '/#token=xyz')
    readLocation()
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ original: '', final: '', language: 'plaintext' })))
    vi.stubGlobal('fetch', fetchMock)

    await api.file({ sessionId: 's1', taskId: 2 }, '/repo/src/a b.ts')

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/tasks/s1/2/file?path=%2Frepo%2Fsrc%2Fa%20b.ts')
    expect((init.headers as Record<string, string>)[TOKEN_HEADER]).toBe('xyz')
  })

  it('turns server error codes into readable errors', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'session-ended' }), { status: 409 }))

    const error = await api.send({ sessionId: 's1', taskId: 2 }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).message).toMatch(/sessão foi encerrada/)
  })

  it('flags 401 as unauthorized', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }))

    const error = await api.inbox().catch((caught: unknown) => caught)

    expect(isUnauthorized(error)).toBe(true)
  })
})
