# Arquitetura de produção — Lia

## Objetivo

Esta conta de demonstração representa a produção do longa-metragem **Lia** por uma empresa fictícia, usando o GraphFlow como sistema operacional de produção e o LTX como plataforma de geração audiovisual. A importação usa como cânone a reescrita presente em `LIA_SOURCE_DIR` e não altera os arquivos de origem.

Empresa: **Aurora Synthetic Pictures**  
Projeto: **Lia — Longa-metragem**  
Chave do projeto: `lia-feature-film`  
Conta proprietária: `marina.alves@aurorapictures.local`

O roteiro canônico contém 70 cenas distribuídas por 8 sequências. Cada cena possui atividade própria, 12 entregas executáveis e um Taste de aprovação.

## Equipe e permissões

| Pessoa | Conta | Função | Cliente | Projeto |
| --- | --- | --- | --- | --- |
| Marina Alves | `marina.alves@aurorapictures.local` | Produtora Executiva | owner | admin |
| Rafael Costa | `rafael.costa@aurorapictures.local` | Diretor | admin | admin |
| Beatriz Nogueira | `beatriz.nogueira@aurorapictures.local` | Roteirista-chefe | member | editor |
| Helena Prado | `helena.prado@aurorapictures.local` | Supervisora de Continuidade | member | editor |
| Camila Rocha | `camila.rocha@aurorapictures.local` | Diretora de Arte | member | editor |
| Lucas Menezes | `lucas.menezes@aurorapictures.local` | Supervisor LTX | member | editor |
| Diego Martins | `diego.martins@aurorapictures.local` | Montador | member | editor |
| André Lima | `andre.lima@aurorapictures.local` | Supervisor VFX | member | editor |
| Sofia Carvalho | `sofia.carvalho@aurorapictures.local` | Supervisora de Som | member | editor |
| Joana Ribeiro | `joana.ribeiro@aurorapictures.local` | Coordenadora de Produção | member | editor |

As senhas são fornecidas exclusivamente por `LIA_OWNER_PASSWORD` e `LIA_TEAM_PASSWORD`. O seed define `must_change_password`, portanto as credenciais temporárias precisam ser substituídas no primeiro acesso.

## Estrutura do grafo

O grafo mestre acompanha cinco fases:

1. Desenvolvimento.
2. Pré-produção.
3. Produção LTX.
4. Pós-produção.
5. Entrega.

As nove disciplinas são Produção, Roteiro, Continuidade, Direção, Arte, LTX, Montagem, VFX e Som.

O fluxo mestre parte de Lia e distribui o trabalho entre gestão de produção e trava de cânone. O Taste de roteiro libera as tarefas de bíblia visual, sistema de personagens/continuidade e pipeline LTX. O Taste de pré-produção libera oito tarefas de sequência, que convergem no Taste de picture lock. Montagem, VFX e Som convergem no Taste final; a tarefa de master e entrega termina no marco **RELEASE — LIA 1.0**.

No modelo, **Tarefa** é trabalho executável; **Ramificação** organiza caminhos; **Marco** representa uma release; e **Taste** é um portão de decisão. Todos os tipos, exceto Taste, podem abrir uma atividade própria. Dentro de cada sequência, os nós de cena são Tarefas e abrem detalhamentos filhos com hierarquia persistida.

| Camada | Quantidade |
| --- | ---: |
| Fases | 5 |
| Disciplinas | 9 |
| Grafos | 89 |
| Atividades | 88 |
| Tarefas | 1.008 |
| Nós no grafo mestre | 23 |
| Edges no grafo mestre | 34 |
| Nós nos detalhamentos | 1.853 |
| Edges nos detalhamentos | 2.685 |
| Nós totais | 1.876 |
| Edges totais | 2.719 |
| Evidências canônicas importadas | 7 |
| Sequências nativas | 8 |
| Cenas nativas | 70 |
| Shots planejados | 210 |
| Takes iniciais | 210 |

As 88 atividades são 10 frentes principais, 8 sequências e 70 cenas. Uma atividade de sequência inclui suas cenas e tarefas de continuidade, auditoria narrativa, dailies LTX e handoff editorial.

## Fluxo de uma cena

Cada cena parte de um entrypoint e se distribui em 12 subtarefas específicas, cobrindo todas as nove áreas:

- Produção libera o pacote, dependências, prazo, risco e orçamento de créditos LTX;
- Roteiro trava beats, ação, diálogo, subtexto e exposição tecnológica;
- Continuidade registra estados, causalidade e ligação com cenas adjacentes;
- Direção define performance/blocking e aprova uma decupagem numerada;
- Arte entrega storyboard 16:9 e referências imutáveis por shot;
- LTX configura shots/prompts/referências, gera takes e fecha selects com manifest;
- Montagem ingere, conforma e monta os selects com handles;
- VFX corrige artefatos e compõe Lia, telas, clima e energia quando aplicável;
- Som constrói voz, ambientes, foley, efeitos e música provisória sincronizada.

As 12 entregas convergem no Taste da cena. As três tarefas LTX separam preparação, geração e aprovação, e registram um manifest reproduzível com `scene`, `shot`, `take`, `model`, `seed`, `references`, `prompt`, `duration` e `decision`. O detalhamento carrega slugline, descrição e função dramática extraídos da lista canônica de cenas.

## Fontes e evidências

O seed importa evidências privadas, com SHA-256 e download autorizado, a partir dos materiais canônicos disponíveis:

- bíblia reescrita;
- roteiro unificado reescrito em Fountain;
- lista reescrita de 70 cenas;
- coverage profissional;
- prompt de storyboard;
- demais referências canônicas selecionadas pelo plano.

Os arquivos são copiados para `var/uploads/<cliente>/<projeto>/`. O navegador nunca recebe um caminho de arquivo direto: o download passa pela API e pelo controle de acesso do cliente/projeto.

## Execução e verificação

Configure no `.env`:

```dotenv
LIA_SOURCE_DIR=/home/robson/Workspace/Lia
LIA_OWNER_PASSWORD=defina-uma-senha-temporaria-forte
LIA_TEAM_PASSWORD=defina-outra-senha-temporaria-forte
```

Depois execute:

```bash
npm run db:seed:lia
npm run db:verify:lia
```

O verificador é somente leitura: confirma os 10 membros, carrega o resumo e os 88 detalhamentos separadamente, valida toda a hierarquia, as entidades cinematográficas e o SHA-256 de uma evidência canônica. Autenticação, autorização e isolamento multiempresa são exercitados pela suíte de integração.

## Melhorias implementadas

1. **Carregamento incremental.** `/projects/:projectId/graph` entrega apenas o grafo mestre, o `activityIndex` e o resumo de produção. `/activities/:activityId` carrega nós, edges, tarefas, comentários e evidências somente quando o usuário abre o detalhamento. O frontend mantém cache por atividade e deduplica requisições simultâneas.
2. **Hierarquia nativa.** `activities.parent_activity_id`, `activities.source_task_id` e `tasks.parent_task_id` persistem atividades, subatividades e subtarefas. A API impede ciclos, protege exclusões com filhos e devolve ancestrais para os breadcrumbs da interface.
3. **Modelo cinematográfico.** `production_sequences`, `production_scenes`, `production_shots` e `production_takes` possuem UUID público, versão otimista, exclusão lógica, relações com atividades/tarefas/evidências e CRUD autorizado. Lia foi migrada para 8 sequências, 70 cenas, 210 shots e 210 takes planejados.

## Próximas melhorias identificadas

O exercício ainda expõe oportunidades concretas para integração LTX, aprovação formal de Taste, review audiovisual, escala visual, atribuições múltiplas, planejamento de produção, operações em massa, workflows configuráveis, colaboração em tempo real, versionamento de artefatos e observabilidade.

Esses itens são conclusões do uso do GraphFlow com a arquitetura de Lia; não fazem parte do seed em si.
