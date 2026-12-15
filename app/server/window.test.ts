import { describe, expect, test } from 'vitest'

import { appUrl, findAppWindow, openWindow } from './window.ts'
import type { Runner } from './window.ts'

const clients = (...list: object[]) => JSON.stringify(list)

describe('findAppWindow (saída de hyprctl clients -j)', () => {
  test('acha pelo título Revisões', () => {
    const json = clients(
      { address: '0x1', class: 'Alacritty', title: 'zsh' },
      { address: '0x2', class: 'chromium', title: 'Revisões (3)' },
    )
    expect(findAppWindow(json)).toBe('0x2')
  })

  test('título tem prioridade sobre a classe do webapp', () => {
    const json = clients(
      { address: '0x1', class: 'chrome-127.0.0.1__-Default', title: 'Outro app local' },
      { address: '0x2', class: 'chromium', title: 'Revisões' },
    )
    expect(findAppWindow(json)).toBe('0x2')
  })

  test('cai na classe chrome-127.0.0.1 quando o título ainda não carregou', () => {
    expect(findAppWindow(clients({ address: '0x9', class: 'chrome-127.0.0.1__-Default', title: '127.0.0.1' }))).toBe('0x9')
  })

  test('nada encontrado, JSON inválido ou forma inesperada', () => {
    expect(findAppWindow(clients({ address: '0x1', class: 'Spotify', title: 'Spotify' }))).toBeNull()
    expect(findAppWindow('not json')).toBeNull()
    expect(findAppWindow('{"address":"0x1","title":"Revisões"}')).toBeNull()
    expect(findAppWindow(clients({ class: 'x', title: 'Revisões' }))).toBeNull()
  })
})

describe('openWindow', () => {
  const fake = (handler: (args: readonly string[]) => { code: number; stdout: string }) => {
    const runs: string[][] = []
    const launches: string[][] = []
    const runner: Runner = {
      run: async (command, args) => {
        runs.push([command, ...args])

        return handler(args)
      },
      launch: (command, args) => {
        launches.push([command, ...args])
      },
    }

    return { runner, runs, launches }
  }

  test('foca a janela existente', async () => {
    const { runner, runs, launches } = fake(args =>
      args[0] === 'clients' ? { code: 0, stdout: clients({ address: '0xa', title: 'Revisões' }) } : { code: 0, stdout: 'ok' },
    )
    expect(await openWindow({ port: 1, token: 't' }, runner)).toBe('focused')
    expect(runs).toEqual([
      ['hyprctl', 'clients', '-j'],
      ['hyprctl', 'dispatch', 'focuswindow', 'address:0xa'],
    ])
    expect(launches).toEqual([])
  })

  test('lança o webapp quando não há janela ou o foco falha', async () => {
    const none = fake(() => ({ code: 0, stdout: '[]' }))
    expect(await openWindow({ port: 47321, token: 'abc', sessionId: 's1', taskId: 3 }, none.runner)).toBe('launched')
    expect(none.launches).toEqual([['omarchy-launch-webapp', 'http://127.0.0.1:47321/#token=abc&session=s1&task=3']])

    const failing = fake(args =>
      args[0] === 'clients' ? { code: 0, stdout: clients({ address: '0xa', title: 'Revisões' }) } : { code: 1, stdout: '' },
    )
    expect(await openWindow({ port: 1, token: 't' }, failing.runner)).toBe('launched')
  })

  test('sem hyprctl, só lança', async () => {
    const launches: string[][] = []
    const runner: Runner = {
      run: async () => {
        throw new Error('spawn hyprctl ENOENT')
      },
      launch: (command, args) => {
        launches.push([command, ...args])
      },
    }
    expect(await openWindow({ port: 2, token: 't' }, runner)).toBe('launched')
    expect(launches).toEqual([['omarchy-launch-webapp', 'http://127.0.0.1:2/#token=t']])
  })

  test('appUrl codifica o fragmento', () => {
    expect(appUrl({ port: 3, token: 'a&b' })).toBe('http://127.0.0.1:3/#token=a%26b')
  })
})
