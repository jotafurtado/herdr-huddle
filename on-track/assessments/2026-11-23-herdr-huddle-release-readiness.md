---
captured: 2026-11-23
owner: Jota Furtado
scope: mod herdr-huddle inteiro (mod, CLI, MCP, hook, plugin, docs e material de divulgação) quanto à prontidão para o primeiro release público
evaluator: anthropic/claude-fable-5-2, com revisão de código independente delegada a openai/gpt-6.2-sol (Codex, sandbox somente leitura)
tracks: []
---

# Assessment: prontidão do herdr-huddle para o release público 0.0.1

## Conclusion

Ainda não. O produto está completo e bem documentado, e o caminho feliz funciona, mas eu não publicaria hoje. Há cinco pendências que afetam a primeira impressão ou a segurança de quem instala, todas de correção curta (estimativa: um a dois dias de trabalho), e o material de divulgação mostra o produto parado quando o diferencial dele é a interação.

O que segura o release, em ordem de consequência:

1. O comando de demonstração do README abre um painel vazio (observado na janela real).
2. Um agente consegue abrir URLs no sistema sem clique do usuário e sem restrição de esquema.
3. Um caminho do data model consegue poluir `Object.prototype` no runtime do mod (reproduzido).
4. O hook do Claude Code pode ficar até 28 minutos esperando um card que nunca apareceu.
5. O repositório não tem commit nem remote; nada do que o README promete (clone, listagem em herdr.dev/mods) existe ainda.

Depois disso, o que mais rende é marketing: um GIF de 20 segundos, a frase de abertura pelo benefício e uma instalação com menos passos.

## Scope and basis

Avaliado: árvore de trabalho de `/Users/jotafurtado/Code/herdr-mods/herdr-huddle` em 2026-11-23, sem commits (`git status` mostra tudo como não rastreado; `git remote -v` vazio). Lidos por inteiro: `README.md`, `RECIPE.md`, `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md`, `install.sh`, `.claude-plugin/*`, `hooks/hooks.json`, `skills/herdr-huddle/SKILL.md`, `docs/agents-snippet.md`, `docs/token-study/README.md`, `cli/src/*.ts`, `mods/huddle/main.js`. Lidos em parte: `mods/huddle/model.js`, `render.js`. Vistas: `preview.png` e `docs/media/{ask,show,comment}.png`. Contrato de referência: `~/.config/herdr-app/AGENTS.md` (herdr-app 0.1.17).

Comandos executados e resultado observado:

- `cd cli && bun test`: 24 pass, 0 fail, 4 arquivos.
- `bun run typecheck` (CLI) e `tsc -p mods/huddle/jsconfig.json` (mod, `checkJs` estrito): sem erros.
- `herdr-app check mods/huddle`: `check passed`.
- `herdr-huddle doctor`: `ok: true`, versão 0.0.1.
- `herdr-app do tab.new` com `{"mod":"huddle","props":{"example":"quick"}}` seguido de `herdr-app shot`: painel com `No Questions Right Now`. A aba foi fechada em seguida.
- Script em Bun importando `setAt` de `mods/huddle/model.js`: `setAt({}, "/__proto__/polluted", "yes")` deixa `({}).polluted === "yes"`.
- Script em Bun com `validateSurface`: `ChoicePicker` com `options: [null]` e árvore cíclica retornam zero problemas.

Fora do escopo: os outros mods de `herdr-mods`, o código do Herdr, e qualquer alteração no subprojeto.

## Criteria

Definidos antes da conclusão:

- C1. Funciona para um estranho: quem segue o README numa máquina limpa chega a um card funcionando, e todo comando documentado faz o que o texto diz.
- C2. Não piora a segurança nem trava o agente: entrada vinda do agente não executa efeito no sistema sem gesto do usuário, e uma falha do Huddle devolve a pergunta ao terminal em vez de bloquear.
- C3. Verificável: testes, typecheck e `herdr-app check` passam e cobrem o que afirmam cobrir.
- C4. Publicável: atende ao que `~/.config/herdr-app/AGENTS.md` exige para herdr.dev/mods (repo público, `RECIPE.md` na ordem pedida, `preview.png`, tópico `herdr-mod`), com licença e avisos de terceiros.
- C5. Vende sozinho: em dez segundos de README a pessoa entende o que ganha, vê o produto em uso e sabe quanto custa instalar.

## Findings

### Bloqueiam o release

- **F1. O exemplo documentado abre vazio.** `mods/huddle/main.js:126-132` ingere os exemplos com o terminal fictício `"example"`; `scoped()` (`main.js:188-192`) filtra por `alive()` (`main.js:177-185`), que exige o terminal em `terminals()` ou `agents()`. Observado: a aba criada com `{"example":"quick"}` mostrou `No Questions Right Now`. Consequência: o trecho "To try the panel without an agent" do README, o primeiro contato de um curioso, falha; dois itens de "Done When" do `RECIPE.md` (`dashboard` e `showcase`) não se cumprem; e `herdr-app check`, que o RECIPE diz exercitar o renderer inteiro, desenha só o estado vazio, então C3 fica furado no mod. Recomendação: isentar entradas `example` do filtro `alive` e acrescentar um teste que falhe se o check não renderizar nenhum card.
- **F2. `openUrl` roda sem clique e aceita qualquer esquema.** `cli/src/validate.ts` aceita `callRendererFunction` com qualquer função de `FUNCTION_NAMES`, que inclui `openUrl`; `main.js` (`answerRendererCalls` e `answerRendererCall`) executa a chamada ao carregar a superfície; `model.js:350` chama `ctx.openUrl`; `main.js:123` entrega a `cx.open_url(url)` sem validar. Verificado por leitura, não executado. Consequência: um `herdr-huddle render` (comando que o usuário tende a liberar sem prompt) vira um caminho para abrir `file:`, esquemas de aplicativos ou páginas arbitrárias sem interação, inclusive por um agente sob prompt injection. Recomendação: recusar `openUrl` em `callRendererFunction`, exigir gesto do usuário, e restringir a `http`, `https` e `mailto` no ponto único de abertura (vale também para `Video` e `AudioPlayer`, `render.js:328-331`).
- **F3. Poluição de protótipo pelo data model.** `getAt` e `setAt` (`mods/huddle/model.js:44-83`) percorrem tokens sem checar propriedade própria. Reproduzido: o caminho `/__proto__/polluted` grava em `Object.prototype`. O validador só exige que `path` comece com `/`. Consequência: uma superfície altera estado compartilhado por todas as outras no mesmo runtime do mod, com efeitos imprevisíveis no renderer. Recomendação: rejeitar os tokens `__proto__`, `constructor` e `prototype` no CLI e no mod, e ler apenas propriedades próprias.
- **F4. O hook pode prender o Claude Code por até 28 minutos.** `cli/src/hook-claude.ts` confere terminal, config, app rodando e aba em tela, mas não confirma que o mod carregou a pergunta antes de entrar em `wait` com `HOOK_WAIT_MS` de 28 min. Com o plugin instalado e o mod ausente (os dois são passos separados no README), com `open: "none"`, ou se `pane.split` falhar, não há card e o agente fica em "running PreToolUse hook". Verificado por leitura, não reproduzido. Consequência: a promessa principal ("Claude Code works with zero prompting") vira o pior modo de falha possível. Recomendação: esperar poucos segundos por um sinal de vida do mod para aquela geração (`panel.json`, `sidebar.json` ou um ack) e, sem ele, fechar a superfície e sair sem decisão, para o prompt nativo assumir. Tratar `open: "none"` como "hook desligado".
- **F5. Nada está publicado.** Sem commits e sem remote; o README manda clonar `https://github.com/jotafurtado/herdr-huddle` e a listagem em herdr.dev/mods depende de repo público com o tópico `herdr-mod` (`~/.config/herdr-app/AGENTS.md`, seção "Layouts and mods other people made"). Consequência: C4 não é atendido hoje. Recomendação: resolver F1 a F4, commitar, publicar, pôr o tópico e conferir a listagem. Antes do primeiro commit, remover as pastas vazias `plugin/` e `skill/` da raiz.

### Corrigir antes ou logo depois

- **F6. Erro de validação no hook bloqueia a ferramenta.** `cli/src/main.ts` sai com código 2 em `ValidationError`, e para um hook PreToolUse o código 2 significa bloqueio. O gatilho é raro (envelope acima de 900 KB, por exemplo). Recomendação: no hook, capturar tudo, registrar em stderr e sair com 0 sem decisão.
- **F7. Comentário pode cair num shell.** `deliverText` (`main.js`) confere `agents()` e depois chama `hc send`, que pode segurar a entrega por até 60 s enquanto há rascunho. Se o agente sair nesse intervalo, o texto selecionado e o comentário, com quebras de linha, chegam a um shell. Achado do Codex, coerente com o código que li. Recomendação: revalidar no momento da entrega ou usar um envio que falhe quando o programa em primeiro plano não é o agente.
- **F8. `sendDataModel: false` é ignorado.** `send` e `writeReply` (`main.js`) sempre gravam `dataModel` inteiro no outbox. Consequência: um campo `obscured` que não está no `context` da ação vai mesmo assim para o agente e fica em texto puro em `~/.config/herdr-app/data/huddle`. Recomendação: respeitar a opção e documentar o que fica em disco.
- **F9. O validador aceita o que o renderer não aguenta.** Observado: `options: [null]` e árvores cíclicas passam com zero problemas. O Codex aponta falha de renderização e trabalho exponencial nesses casos; isso não foi reproduzido na janela. Recomendação: validar a forma interna dos componentes, detectar ciclos e limitar nós expandidos.
- **F10. Locks sem dono e corridas no snapshot da sidebar.** `withLock`, `withSidebarLock` e `ensurePanel` removem o lock no `finally` mesmo que outro processo o tenha recriado após os 10 s de expiração; `releasePanel` apaga `layout-restore.json` fora do lock. Achado do Codex, padrão confirmado em `cli/src/bridge.ts` e `cli/src/herdr.ts`; nenhuma corrida foi reproduzida. Consequência provável: sidebar que não volta ao estado anterior em uso com vários agentes. Recomendação: lock com token de dono e toda mutação do snapshot sob o mesmo lock.
- **F11. Arestas menores, todas verificadas no código.** `--timeout abc` vira `NaN` e o `wait` nunca expira (`main.ts`, `bridge.ts`). O help omite os estados `call`, `functionResult` e `invalid`. `currentTerminal()` aceita `.` e `..`. Duas perguntas de AskUserQuestion com o mesmo texto sobrescrevem a mesma chave em `answersFrom`. `install.sh` troca `~/.local/bin/herdr-huddle` com `ln -sfn` sem checar o que havia lá. `doctor` não mostra `commentChip`. Não há coleta de `terminals/<id>/` nem de `calls-*.json` (hoje 7 pastas e 12 KB nesta máquina).
- **F12. Sem CI.** Não existe `.github/`. Os 24 testes e os dois typechecks só rodam à mão. Recomendação: um workflow com `bun test`, `bun run typecheck` e o `tsc` do mod.
- **F13. Conformidade MCP.** O Codex relata `ping` com id `null` respondido com sucesso, ids `1` e `"1"` colidindo no cancelamento e `tools/call` aceito antes de `initialize`. Não verificado por mim. Baixo impacto com os clientes atuais.

### Produto e marketing

- **M1. Não há demonstração em movimento.** O README tem quatro capturas estáticas de boa qualidade (`preview.png` 2400x1377, três em `docs/media/`), mas o valor do Huddle é o gesto: a pergunta aparece, um clique, o agente segue. Consequência: C5 fica pela metade; quem passa pelo repo ou pela galeria vê um formulário. Recomendação: um GIF ou vídeo de 15 a 25 s no topo (pergunta chega, clique, agente continua; depois selecionar texto e comentar). É o item de marketing de maior retorno.
- **M2. A abertura fala de protocolo antes do benefício.** "Huddle, A2UI for Herdr." vem primeiro; A2UI é jargão para a maior parte do público, e o benefício ("You answer with a click") fica em segundo. Recomendação: inverter. Algo como "Your coding agents ask, you answer with a click." como frase principal, e A2UI como credencial técnica na linha seguinte. Usar a mesma frase na descrição do repo no GitHub e no `plugin.json`.
- **M3. O README anuncia um custo com base fraca.** A tabela de tokens mostra o Huddle custando de 2 a 4 vezes mais que Markdown em perguntas, com uma execução por cenário (`docs/token-study/README.md` admite isso) e as amostras em `.local/`, que está no `.gitignore`, portanto fora do repo. Consequência: expõe um ponto fraco em destaque com dado que ninguém consegue reproduzir. Recomendação: no README, uma frase honesta com link; a tabela fica em `docs/token-study`, com as amostras versionadas.
- **M4. A instalação tem atrito demais para a promessa.** São até seis passos em três ferramentas: clone, `install.sh`, plugin do Claude Code, snippet no `AGENTS.md`, skill e, para o modo que o próprio README diz ser o melhor (sidebar) e que é pré-requisito do Comment in Huddle, `layout.clone`, `mod.clone` de `tabs` e edição manual de JSON. O prompt de instalação traz o placeholder `<this repo>`. Não há seção de atualização nem de desinstalação, e nenhuma versão mínima do Herdr (testado em 0.1.17; o mod usa `openOverlay` com `kind: "window"`, `focused().selection` e `terminal.copy`). Recomendação: um `herdr-huddle setup` que faça o docking na sidebar e ofereça os passos opcionais; trocar o placeholder pela URL real; `claude plugin marketplace add jotafurtado/herdr-huddle` em vez de `.`; seções "Update" e "Uninstall"; "macOS only for now" e a versão mínima do Herdr logo abaixo de "Install", não só em "Limits".
- **M5. Falta um parágrafo de confiança.** O Huddle intercepta uma ferramenta do agente, escreve respostas em disco e injeta texto em terminais. O README não diz o que lê, o que grava, o que nunca sai da máquina. Recomendação: uma seção curta "Security and Privacy", que também responde por antecipação a F2, F7 e F8.
- **M6. Status do A2UI.** Uma busca na web retornou fontes em conflito: a2ui.org rotula a v1.0 como release candidate, e o blog do Google a anuncia como estável. Recomendação: conferir a página da especificação no dia do release e ajustar a redação ("v1.0" ou "v1.0 release candidate").
- **M7. Sinais de maturidade.** Versão `0.0.1` com "First public release" lê como experimento; `0.1.0` comunica melhor um primeiro release utilizável. O nome "Huddle" é genérico e disputa busca com o Slack Huddles; o repo `herdr-huddle` ameniza. Recomendação: `0.1.0`, e tópicos `herdr-mod`, `a2ui`, `claude-code`, `mcp`, `generative-ui` no GitHub.
- **M8. `preview.png`.** Mostra o prompt do Claude Code com o texto selecionado (faixa azul), que compete com o card. Recomendação: refazer sem seleção, de preferência no modo sidebar, que é o recomendado.
- **M9. Não há plano de lançamento no repo.** Nenhum rascunho de anúncio, post ou roteiro de demo. Recomendação: listar três canais (galeria herdr.dev/mods, comunidade do Herdr, comunidade A2UI) e um texto curto reutilizável.

### O que existe e está bom

- Escopo coerente e diferenciado: hook que dispensa prompting, cards informativos, comentário sobre seleção, catálogo próprio com Table, Chart, Diagram, Code, Steps e Metric.
- `RECIPE.md` segue a ordem pedida pelo Herdr (o que se vê, como se comporta, de que é feito, armadilhas, critérios de pronto) e declara programas executados e arquivos lidos.
- CLI sem dependências de runtime, escrita atômica com rename, validação com mensagens que o agente consegue corrigir, `surfaceId` restrito por regex, gerações por `createdAt`.
- Limites documentados com franqueza; `LICENSE` MIT, `THIRD_PARTY_NOTICES.md` e `CHANGELOG.md` presentes; autoria consistente.
- Launcher encontra o Bun fora do PATH (confirmado pelo Codex com `env -i`).

## Evidence against conclusion

- O caminho feliz funciona em uso diário do autor: `doctor` retorna `ok`, a sidebar está ativa nesta máquina e as capturas vêm de sessões reais.
- F2 e F3 exigem um agente malicioso ou sob prompt injection, e esse agente em geral já tem shell. Para um 0.0.1 entre early adopters, é defensável publicar com aviso de preview.
- F4 depende de instalação parcial ou de `open: "none"`; quem segue o README inteiro não cai nele.
- F1 não afeta o uso com agentes, só a demonstração.
- Publicar cedo traz feedback que nenhuma revisão interna traz.

Mesmo assim mantenho a conclusão: F1 e F4 atingem justamente o primeiro contato, e F2 e F3 são baratos de fechar antes de haver usuários.

## Limitations

- Não exercitei ao vivo: `ask` e `wait` com resposta, o hook com AskUserQuestion, o botão Comment in Huddle, o servidor MCP com um cliente real, nem instalação em máquina limpa. Linux e Windows não foram testados.
- F4, F6, F7 e F10 vêm de leitura de código, sem reprodução. F13 e a parte de falha de renderização de F9 são relato do Codex sem verificação minha. O relatório completo do Codex está em `/private/tmp/claude-501/-Users-jotafurtado-Code-herdr-mods-herdr-a2ui/773fe6bd-e1c9-4e5c-a1fd-bbe0626e3223/scratchpad/codex-review-herdr-huddle.md` (pasta temporária).
- Não consultei o GitHub: a existência do repo remoto, sua descrição e seus tópicos são desconhecidos.
- As regras de herdr.dev/mods vêm do `AGENTS.md` local; a galeria em si não foi aberta.
- O status do A2UI vem de uma única busca, com fontes divergentes.
- O Memorix não tinha projeto vinculado nesta sessão, então decisões anteriores (como a troca de nome a partir de `herdr-a2ui`) não foram consideradas.
- `render.js`, `herdr-catalog.js` e `examples/index.js` foram lidos só em parte por mim; a leitura integral foi do Codex.
- A avaliação de marketing é julgamento sobre os artefatos do repo, sem dados de público ou de concorrentes.

## Recommendations

Prioridade segue a consequência descrita em cada achado.

1. Antes de publicar: F1 (exemplos), F2 (`openUrl`), F3 (protótipo), F4 (hook sem card), com um teste para cada um.
2. Junto: F6 (hook nunca sai com 2), F8 (`sendDataModel`), e os itens triviais de F11 (`--timeout`, help, `.` e `..`).
3. Publicação: remover `plugin/` e `skill/`, primeiro commit, repo público, tópico `herdr-mod`, conferir herdr.dev/mods (F5). CI mínimo (F12).
4. Marketing no mesmo release: GIF no topo (M1), abertura pelo benefício (M2), tabela de tokens fora do README (M3), URL real e "macOS only" na instalação (M4), seção de segurança e privacidade (M5), `preview.png` novo (M8).
5. Em seguida: `herdr-huddle setup` com docking automático, seções de atualização e desinstalação (M4), F7, F9, F10, coleta de estado antigo (F11), plano de lançamento (M9).
6. Decisões do autor: versão `0.1.0` (M7) e redação sobre o status do A2UI (M6).
