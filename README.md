# GraphFlow

Aplicação de gestão visual de projetos com grafos mestre e de detalhamento, atividades, tarefas, comentários, evidências, autenticação, permissões e isolamento por cliente. O frontend em JavaScript/SVG, a API Express e o MariaDB são servidos pela mesma origem em `http://localhost:4173`.

## Executar localmente

Pré-requisitos: Node.js 18+, npm e MariaDB 10.6+ instalado no sistema. Não é necessário manter o serviço global do MariaDB ativo: o projeto inicializa uma instância isolada em `var/mariadb`, na porta `3307`.

Na primeira execução:

```bash
npm install
cp .env.example .env
```

Defina no `.env` pelo menos uma senha forte para `DB_PASSWORD` e outra para `BOOTSTRAP_ADMIN_PASSWORD`. Coloque senhas entre aspas, principalmente quando contiverem `#`. Depois execute:

```bash
npm run local:start
```

Esse comando, de forma idempotente:

1. inicializa e inicia o MariaDB local;
2. cria `graphflow`, `graphflow_test` e o usuário restrito da aplicação;
3. aplica as migrations SQL;
4. cria o primeiro superadministrador e importa `data/project-graph.json`;
5. inicia a aplicação em `http://localhost:4173`.

Use `Ctrl+C` para encerrar a API. O banco permanece ativo para as próximas execuções e pode ser parado com `npm run db:stop`.

Depois que o ambiente já estiver preparado, estes comandos também são úteis:

```bash
npm start             # inicia a aplicação
npm run dev           # inicia com recarga automática do backend
npm run db:status     # mostra o estado do MariaDB local
npm run db:migrate    # aplica migrations pendentes
npm run db:seed       # repete o seed/importação com segurança
npm run db:seed:lia   # cria a conta e a arquitetura de produção do filme Lia
npm run db:verify:lia # valida login, estrutura, isolamento e evidências de Lia
npm run db:reset-admin-password # redefine a senha inicial a partir do .env
```

Se `npm run local:start` informar que o MariaDB não está instalado, em Debian/Ubuntu instale-o com `sudo apt-get install mariadb-server mariadb-client` e repita o comando.

## Login inicial

O e-mail e a senha iniciais são exclusivamente os valores de `BOOTSTRAP_ADMIN_EMAIL` e `BOOTSTRAP_ADMIN_PASSWORD` do seu `.env`. O usuário inicial é `superadmin` e deve trocar a senha no primeiro login.

Não versione o `.env`. O arquivo `.env.example` contém apenas valores de referência e precisa ser personalizado antes de uso compartilhado ou produção.

## Banco, migrations e seed

- Migrations versionadas: `server/migrations/*.sql`.
- Persistência local: `var/mariadb/`.
- Evidências privadas: `var/uploads/<cliente>/<projeto>/`.
- Fixture de migração: `data/project-graph.json`.

`data/project-graph.json` não é lido pelo frontend e não recebe gravações: ele é usado somente pelo seed idempotente. `data/schedule.json` é a fixture demonstrativa da visualização temporal e é servida diretamente para a rota Schedule. A API reconstrói o resumo compatível com o `ProjectGraph` a partir das tabelas normalizadas; cada detalhamento é carregado separadamente quando aberto.

O usuário `graphflow_app` recebe somente `SELECT`, `INSERT`, `UPDATE` e `DELETE`. Criação de bancos, grants e migrations usam a conexão administrativa local configurada no `.env`.

### Conta de demonstração cinematográfica: Lia

O seed opcional de Lia transforma o material canônico de `/home/robson/Workspace/Lia` em uma empresa multiusuário e uma arquitetura de produção completa. Defina `LIA_SOURCE_DIR`, `LIA_OWNER_PASSWORD` e `LIA_TEAM_PASSWORD` no `.env` e execute:

```bash
npm run db:seed:lia
npm run db:verify:lia
```

O seed é idempotente, atualiza apenas versões pendentes do plano de produção e nunca redefine a senha de uma conta existente. As senhas iniciais não ficam versionadas e todos os membros precisam trocá-las no primeiro acesso. `db:verify:lia` é somente leitura e não depende das senhas dos colaboradores. A arquitetura está documentada em [docs/lia-production-architecture.md](docs/lia-production-architecture.md).

## Testes

```bash
npm test
npm run test:integration
```

Os testes de integração usam exclusivamente `graphflow_test` e cobrem a paridade do seed, CRUD multiempresa, persistência e a regra de ligações de saída por tipo de nó.

## API

A API fica em `/api/v1` e usa sessões com cookie HttpOnly, token CSRF e controle de versão otimista. Erros seguem Problem Details. Recursos de outro cliente retornam `404`.

Principais grupos:

- `/api/v1/auth/*`: login, logout, sessão, troca de senha e contexto ativo.
- `/api/v1/clients/*`: clientes, membros, convites, projetos e auditoria.
- `/api/v1/projects/:projectId/graph`: grafo mestre, índice leve de atividades e resumo de produção.
- `/api/v1/activities/:activityId`: detalhamento completo carregado sob demanda.
- `/api/v1/graphs/*`: nós, edges, movimentação e criação conectada.
- `/api/v1/activities/*` e `/api/v1/tasks/*`: atividades, tarefas, responsáveis, comentários e evidências.
- `/api/v1/projects/:projectId/production`, `/sequences`, `/scenes`, `/shots` e `/takes`: domínio cinematográfico e CRUD hierárquico.
- `/api/health/live` e `/api/health/ready`: saúde do processo e do banco.

Papéis suportados:

- sistema: `superadmin`;
- cliente: `owner`, `admin`, `member`, `viewer`;
- projeto: `admin`, `editor`, `commenter`, `viewer`.

## Regras do editor

- Todo projeto novo começa com um nó mestre `project-start`, usando o nome do projeto e funcionando como entrada para seu primeiro detalhamento.
- Todos os nós, exceto `taste`, podem abrir seu detalhamento; quando ainda não existe, a API cria o entrypoint da atividade.
- Nós `taste` são portões de aprovação e permanecem no grafo atual, sem navegar para Activities.
- O detalhe reutiliza o mesmo editor, incluindo criação, edição, seleção, exclusão e movimentação de nós e linhas.
- Atividades e tarefas possuem relações pai/filho nativas, prevenção de ciclos e breadcrumbs persistidos pelo banco.
- Um nó aceita vários edges de entrada. Todos os tipos, exceto `task`, aceitam vários edges de saída; em tarefas, criar ou reconectar outra saída substitui a anterior na mesma transação.
- Uma linha pode ser selecionada, apagada individualmente e reposicionada por arraste; o deslocamento fica salvo em `routeOffset`.
- Tarefas exibem progresso de 0 a 100, comentários, atribuições e evidências privadas.

## Schedule

A navegação `Schedule` abre a rota `#/schedule`. A escala `DAY` mostra tarefas individuais e a escala `WEEK` agrupa os mesmos dados em pacotes de trabalho, com participantes, progresso, bloqueios e dependências deduplicadas. Pan, zoom, `Fit`, minimapa, filtros, seleção, painel adaptativo e drill-down semanal estão disponíveis sem recarregar a página.

O modelo de dados, as regras de agregação e a API pública estão documentados em [`docs/schedule.md`](docs/schedule.md).

## Estrutura principal

```text
server/
  cli/             automação do banco, seed e execução local
  migrations/      DDL versionado
  routes/          autenticação, administração, grafos e tarefas
  app.js           composição Express e arquivos estáticos
js/
  ProjectGraph.js  editor SVG
  ApiClient.js     cliente HTTP e controle de versão
  app.js           shell, rotas e sincronização
data/
  project-graph.json fixture histórica usada somente no seed
  schedule.json      fixture demonstrativa da agenda semântica
```
