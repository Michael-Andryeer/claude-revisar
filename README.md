# claude-revisar

Revisão das tarefas que o Claude Code termina, fora do terminal. Quando o Claude publica o
Artifact de resumo de uma tarefa, chega uma notificação "Revisão pronta"; o app abre numa janela
própria com a caixa de entrada de todas as sessões e worktrees, o diff lado a lado ou unificado
com cores de sintaxe, comentário por linha e por arquivo, e o envio dos comentários de volta para
a sessão que fez a tarefa.

## Como funciona

```
sessão do Claude Code (mod)        ~/.cache/claude-revisar/          app (servidor + interface)
  captura o original de cada  ──►  sessions/<id>/session.json   ◄──  lê tudo a cada 1 s
  arquivo editado                  sessions/<id>/reviews/*.json      notifica revisões novas
  fecha a tarefa no Artifact       sessions/<id>/outbox/*.json  ◄──  "Enviar comentários"
  entrega os comentários      ◄──  (o mod lê a própria pasta)
```

| Pasta | O que é |
|---|---|
| `mod/` | Mod do Claude Code: captura os originais (Edit, Write, NotebookEdit e Bash), fecha a tarefa quando o Artifact é publicado, grava a revisão em disco, entrega os comentários do app como mensagem sua e mostra as pendências na status line |
| `app/server/` | Servidor local (Node, só `127.0.0.1`, token em toda chamada): API, notificações, janela única no Hyprland, limpeza de sessões antigas |
| `app/web/` | Interface (React, Vite, Monaco) |
| `app/shared/` | Contratos entre o servidor e a interface |
| `app/systemd/` | Unit do systemd de usuário |

## Instalar

Requisitos: Omarchy/Hyprland, `/usr/bin/node` 22.18 ou mais novo (roda TypeScript direto),
`notify-send` e `systemd --user`.

**1. Servidor e interface.** O serviço do systemd espera o repositório em
`~/projects/claude-revisar`:

```bash
git clone https://github.com/Michael-Andryeer/claude-revisar ~/projects/claude-revisar
cd ~/projects/claude-revisar/app
npm install
npm run install:local     # build da interface, unit do systemd e reinício do servidor
```

**2. O mod**, no prompt de uma sessão do Claude Code no terminal:

```
/plugin install revisar --marketplace Michael-Andryeer/claude-revisar
```

Responda `y` para adicionar o marketplace e escolha o escopo do usuário. De um shell:

```bash
claude plugin install revisar --marketplace Michael-Andryeer/claude-revisar
```

No app desktop, onde `/plugin` não roda: clique em + ao lado da caixa do prompt, depois em
Plugins, Add marketplace com `Michael-Andryeer/claude-revisar` e Add plugin.

Numa sessão nova, `/revisar` abre o app.

## Usar

- No fim da tarefa, o Claude chama a ferramenta `anotar` (arquivos importantes e o porquê) e
  publica o Artifact. A notificação "Revisão pronta" aparece; clique para abrir.
- Quando o trabalho passou por várias worktrees (ou checkouts git), a publicação grava uma
  tarefa por worktree, cada uma com a sua branch; arquivos fora de git ficam numa tarefa própria
  e as tarefas do mesmo fechamento chegam numa notificação só. No `anotar`,
  `tasks: [{ path, title, link }]` dá a cada tarefa um título e o link do PR, que aparecem na
  caixa de entrada, na tarefa e na mensagem dos comentários enviada à sessão.
- `/revisar` no Claude Code abre o app na primeira tarefa do último fechamento da sessão.
- A status line mostra `Revisão 1/3 · /revisar` enquanto houver tarefa pendente da sessão, ou
  `N revisões pendentes · /revisar` quando houver mais de uma.

### Atalhos

| Tecla | Ação |
|---|---|
| `j` / `k` | próximo / anterior arquivo |
| `]` / `[` | próxima / anterior mudança no diff |
| `r` | marca ou desmarca revisado |
| `c` | comenta a linha do cursor; `Shift+C` comenta o arquivo |
| `v` | alterna lado a lado / unificado |
| `Alt+↓` / `Alt+↑` | próxima / anterior tarefa |
| `Ctrl+Enter` | envia os comentários da tarefa |
| `?` | mostra os atalhos |

## O que fica de fora da revisão

Arquivos em `/tmp`, em `~/.claude`, em qualquer `.ai-plans/` e lockfiles
(`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml` e parecidos).

## Segurança

O servidor escuta só em `127.0.0.1` e exige o token de `~/.cache/claude-revisar/server.json`
(permissão `0600`) no cabeçalho `x-revisar-token`; também confere `Host` e `Origin`. Sem isso,
uma página aberta no navegador poderia ler o seu código pelo localhost ou forjar comentários que
chegariam ao Claude como pedido seu.

## Desligar

```bash
systemctl --user stop claude-revisar
```

e, no Claude Code, `/plugin uninstall revisar`. Os dados ficam em
`~/.cache/claude-revisar` (sessões encerradas há mais de 7 dias sem pendência são apagadas
sozinhas).

## Desenvolver

```bash
cd app
npm test                  # Vitest: contratos, servidor e interface
npm run typecheck
npm run dev:web           # interface com hot reload (precisa do servidor no ar)
cd .. && claude plugin test mod && claude plugin validate mod
```

Para rodar o mod direto desta pasta, no lugar da versão instalada pelo `/plugin install`
(as duas juntas carregam o mod em dobro), use em `~/.claude/settings.json`:

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/home/<você>/projects/claude-revisar/mod" } }
```

## Licença

MIT, veja [`LICENSE`](LICENSE).
