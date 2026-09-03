# Schedule semântico

A rota `#/schedule` apresenta o mesmo planejamento em duas escalas. `DAY` renderiza tarefas individuais; `WEEK` deriva pacotes de trabalho e dependências agregadas sem alterar o JSON original. O estado público fica disponível em `window.schedule` enquanto a rota está aberta.

## Fonte de dados

Na aplicação, a agenda é construída por `ScheduleDataAdapter` a partir do grafo do projeto ativo e, quando existe um contexto de atividade, dos detalhes retornados pela API. Nós de tarefa, dependências, status, progresso, grupos de entrega e Taste são dados vivos do projeto; trocar de projeto ou de atividade reconstrói a agenda.

`data/schedule.json` não é a fonte de tarefas da aplicação. Ele funciona apenas como metadado visual compatível para datas e avatares que ainda não estejam persistidos no banco. Nós sem correspondência nesse arquivo continuam aparecendo e recebem datas provisórias determinísticas, marcadas internamente com `scheduleInferred: true`.

O mesmo arquivo também alimenta a página isolada `tests/schedule-visual.html`. Os componentes não contêm nomes de tarefas, datas, responsáveis, pacotes ou disciplinas. Para adicionar uma tarefa nesse fixture, inclua um objeto em `tasks` com:

```json
{
  "id": "task-new",
  "type": "task",
  "label": "New task",
  "disciplineId": "tech",
  "workPackageId": "playable-prototype",
  "status": "todo",
  "progress": 0,
  "startDate": "2026-09-12",
  "endDate": "2026-09-13",
  "plannedEffort": 2,
  "assigneeIds": ["user-diego"],
  "critical": false,
  "tasteId": "taste-2d"
}
```

Datas usam exclusivamente `YYYY-MM-DD` e são interpretadas em UTC. `startDate` e `endDate` são inclusivas. `forecastEndDate` é opcional e comunica uma previsão diferente da data planejada.

## Reagendamento por arrastar e soltar

Na escala `DAY`, cada barra de tarefa pode ser arrastada horizontalmente. O deslocamento encaixa em dias inteiros, preserva a duração da tarefa e salva `startDate`/`dueDate` imediatamente. Tarefas da tabela `tasks` usam o endpoint de tarefa; nós de tarefa que existam apenas no grafo persistem as mesmas datas no metadado do nó.

O drop é rejeitado quando sobrepõe um predecessor ou sucessor. A coluna de destino fica destacada durante o gesto, a barra indica destinos inválidos e uma confirmação acessível informa o resultado da gravação. Para teclado, `Shift + ←` e `Shift + →` movem a tarefa em um dia.

## Pacotes, pessoas e dependências

Crie um item em `workPackages` e liste seus `taskIds`. A agregação calcula menor início, maior fim, progresso ponderado por `plannedEffort`, total concluído, bloqueios, responsáveis únicos, status e caminho crítico. `primaryAssigneeId` é opcional e mantém a liderança em primeiro lugar.

Cada pessoa fica em `users` e precisa ter um `avatarUrl`. Para atribuir várias pessoas, adicione seus IDs em `assigneeIds`; o resumo semanal elimina repetições, mostra até quatro retratos e usa `+N` para o restante.

Dependências ficam em `edges`:

```json
{
  "id": "edge-source-target",
  "source": "task-source",
  "target": "task-target",
  "type": "dependency",
  "critical": true,
  "blocked": false
}
```

Na semana, edges internos ao mesmo pacote desaparecem. Edges entre pacotes são deduplicados; `critical` e `blocked` são promovidos quando qualquer edge de origem possuir esses estados. Para conectar uma atividade ao Taste, use o ID do Taste em `target` e `type: "taste"`.

## API pública

```js
schedule.setScale("day");
schedule.setScale("week");
schedule.setDetail("tasks");
schedule.setDetail("summary");
schedule.selectItem("task-core-loop");
schedule.focusDateRange("2026-09-01", "2026-09-14");
await schedule.rescheduleTask("task-core-loop", "2026-09-03");
schedule.fitView();
schedule.setFilters({ disciplineId: "tech", status: "inProgress" });
schedule.refresh();
schedule.destroy();
```

Eventos emitidos pela raiz da agenda:

- `schedule:scale-change`, com `scale` e `detail`;
- `schedule:item-select`, com o item derivado e a escala atual;
- `schedule:drill-down`, com pacote e intervalo de datas.

## Nova escala temporal

Para adicionar `month` ou `quarter`:

1. inclua a escala e seu detalhe padrão em `ScheduleState.js`;
2. adicione a unidade, os limites e o cabeçalho em `DateUtils.js`;
3. adicione largura, altura de raia e densidade em `ScheduleLayout.js`;
4. escolha o nível de agregação no `ScheduleView.js` sem duplicar a fonte;
5. cubra datas, agregação, edges, filtros, métricas e imutabilidade em `tests/schedule.test.js`.

## Desempenho e acessibilidade

O viewport existente do GraphFlow fornece pan, zoom, `Fit` e `ResizeObserver`. Atividades continuam em HTML e conexões em SVG no mesmo sistema de coordenadas. Agregações são calculadas sem mutar a fonte e o pacote completo é mantido em cache para seleção e drill-down. Botões têm foco visível, rótulos de status, tooltips e navegação por setas; animações respeitam `prefers-reduced-motion`.
