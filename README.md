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

O JSON não é lido pelo frontend e não recebe gravações. Ele é usado somente pelo seed idempotente. A API reconstrói um agregado compatível com o formato histórico do `ProjectGraph` a partir das tabelas normalizadas.

O usuário `graphflow_app` recebe somente `SELECT`, `INSERT`, `UPDATE` e `DELETE`. Criação de bancos, grants e migrations usam a conexão administrativa local configurada no `.env`.

## Testes

```bash
npm test
npm run test:integration
```

Os testes de integração usam exclusivamente `graphflow_test` e cobrem a paridade do seed, CRUD multiempresa, persistência e a regra de no máximo um edge de saída por nó.

## API

A API fica em `/api/v1` e usa sessões com cookie HttpOnly, token CSRF e controle de versão otimista. Erros seguem Problem Details. Recursos de outro cliente retornam `404`.

Principais grupos:

- `/api/v1/auth/*`: login, logout, sessão, troca de senha e contexto ativo.
- `/api/v1/clients/*`: clientes, membros, convites, projetos e auditoria.
- `/api/v1/projects/:projectId/graph`: agregado completo do projeto.
- `/api/v1/graphs/*`: nós, edges, movimentação e criação conectada.
- `/api/v1/activities/*` e `/api/v1/tasks/*`: atividades, tarefas, responsáveis, comentários e evidências.
- `/api/health/live` e `/api/health/ready`: saúde do processo e do banco.

Papéis suportados:

- sistema: `superadmin`;
- cliente: `owner`, `admin`, `member`, `viewer`;
- projeto: `admin`, `editor`, `commenter`, `viewer`.

## Regras do editor

- Todo nó do grafo mestre abre seu detalhamento; quando ainda não existe, a API cria o entrypoint da atividade.
- O detalhe reutiliza o mesmo editor, incluindo criação, edição, seleção, exclusão e movimentação de nós e linhas.
- Um nó aceita vários edges de entrada e no máximo um edge de saída. Criar ou reconectar outra saída substitui a anterior na mesma transação.
- Uma linha pode ser selecionada, apagada individualmente e reposicionada por arraste; o deslocamento fica salvo em `routeOffset`.
- Tarefas exibem progresso de 0 a 100, comentários, atribuições e evidências privadas.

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
```
