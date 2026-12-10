# multitenant-rls-postgres

Isolamento entre tenants feito pelo próprio PostgreSQL, com Row-Level Security, e conferido por uma matriz de testes no CI.

Projeto de estudo pessoal, com dados sintéticos.

## Problema

Quando vários clientes (tenants) dividem as mesmas tabelas, o isolamento costuma depender de cada consulta lembrar o `WHERE tenant_id = ...`. Uma consulta esquecida basta para um tenant ler ou alterar dados de outro. Aqui quem filtra é o banco: a aplicação declara o tenant da transação e as políticas de RLS valem para toda consulta, inclusive as escritas sem filtro. Sem tenant declarado, nada aparece e nada é gravado.

## Arquitetura

```mermaid
sequenceDiagram
    participant C as "Cliente"
    participant A as "API Fastify"
    participant P as "Pool pg (rls_app)"
    participant B as "PostgreSQL com RLS"
    C->>A: "GET /projects + Authorization: Bearer token"
    A->>A: "confere HMAC e validade, extrai o tenant"
    A->>P: "withTenant(tenant)"
    P->>B: "BEGIN"
    P->>B: "set_config('app.tenant_id', $1, true)"
    P->>B: "SELECT ... FROM projects (sem WHERE tenant_id)"
    B-->>P: "só as linhas do tenant (política USING)"
    P->>B: "COMMIT: o tenant sai da conexão"
    A-->>C: "200 com os projetos do tenant"
```

- O tenant vem de um token assinado com HMAC no cabeçalho `Authorization`. Cabeçalho, query ou corpo enviados pelo cliente não escolhem tenant.
- Toda consulta passa por `withTenant` ([src/db.ts](src/db.ts)): `BEGIN`, `set_config('app.tenant_id', $1, true)`, consultas, `COMMIT`.
- Três papéis no banco:
  - `postgres`, admin do container local: cria os papéis, roda migrations e seed. A API nunca usa.
  - `rls_owner`: dono das tabelas, sem login. As migrations chegam a ele por `SET ROLE`.
  - `rls_app`: papel da API. Não é dono, não tem `BYPASSRLS` nem `TRUNCATE`.
- Modelo: `tenants`, `projects` e `tasks`, cada linha com seu tenant ([db/migrations](db/migrations)).

## Como rodar

Requisitos: Node 22.12 ou mais novo e Docker. Comandos em bash.

```bash
npm install
cp .env.example .env   # preencha TOKEN_SECRET; o arquivo mostra como gerar
npm run db:up          # PostgreSQL 17 na porta 54329
npm run db:migrate
npm run db:seed        # tenants alfa, beta e gama
npm run dev            # API em http://localhost:3000

TOKEN=$(npm run --silent token -- alfa)
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/projects
```

Rotas: `GET` e `POST /projects`, `GET`, `PATCH` e `DELETE /projects/:id`, `GET` e `POST /projects/:id/tasks`, `PATCH` e `DELETE /tasks/:id`, `GET /project-summaries`. Para desligar o banco: `npm run db:down`.

## Matriz de isolamento

Cada caso roda como `rls_app`, numa transação desfeita no fim. A sessão é do tenant Alfa, exceto em "sem tenant". A linha alvo é de Alfa (mesmo tenant), de Beta (outro tenant) ou de Alfa sem tenant declarado. A tabela é gerada por `npm run matrix` a partir do resultado de [test/isolation-matrix.test.ts](test/isolation-matrix.test.ts), e o CI falha se ela ficar desatualizada.

<!-- matrix:start -->
| Tabela | Cenário | select | insert | update | delete |
| --- | --- | --- | --- | --- | --- |
| `tenants` | mesmo tenant | vê a linha | bloqueado, sem GRANT | altera 1 linha | bloqueado, sem GRANT |
| `tenants` | outro tenant | não vê nada | bloqueado, sem GRANT | altera 0 linhas | bloqueado, sem GRANT |
| `tenants` | sem tenant | não vê nada | bloqueado, sem GRANT | altera 0 linhas | bloqueado, sem GRANT |
| `projects` | mesmo tenant | vê a linha | grava | altera 1 linha | remove 1 linha |
| `projects` | outro tenant | não vê nada | bloqueado pela política | altera 0 linhas | remove 0 linhas |
| `projects` | sem tenant | não vê nada | bloqueado pela política | altera 0 linhas | remove 0 linhas |
| `tasks` | mesmo tenant | vê a linha | grava | altera 1 linha | remove 1 linha |
| `tasks` | outro tenant | não vê nada | bloqueado pela política | altera 0 linhas | remove 0 linhas |
| `tasks` | sem tenant | não vê nada | bloqueado pela política | altera 0 linhas | remove 0 linhas |
| `project_summaries` (view) | mesmo tenant | vê a linha | não se aplica | não se aplica | não se aplica |
| `project_summaries` (view) | outro tenant | não vê nada | não se aplica | não se aplica | não se aplica |
| `project_summaries` (view) | sem tenant | não vê nada | não se aplica | não se aplica | não se aplica |

Tabela escrita a partir das expectativas dos testes e ainda não gerada por uma execução. Rode `npm run matrix` com o banco no ar.
<!-- matrix:end -->

"bloqueado pela política": o `WITH CHECK` recusou a linha. "bloqueado, sem GRANT": o papel não tem o privilégio.

## Armadilhas que a PoC evita

Cada item tem teste em [test/pitfalls.test.ts](test/pitfalls.test.ts), mostrando a forma errada vazando e a forma usada aqui contida.

1. **Superusuário e dono ignoram RLS.** Superusuário e papéis com `BYPASSRLS` passam por cima das políticas. O dono da tabela também, se não houver `FORCE ROW LEVEL SECURITY`. Por isso FORCE em todas as tabelas e a API num papel que não é dono.
2. **`SET` sem `LOCAL` vaza no pool.** O valor fica na conexão, e o próximo pedido que recebe essa conexão herda o tenant. O teste prova o vazamento com [src/demo/unsafe-session-tenant.ts](src/demo/unsafe-session-tenant.ts) e prova que `withTenant` devolve a conexão limpa, inclusive quando a transação falha.
3. **Chave estrangeira entre tenants.** A checagem de FK não passa pelo RLS. Com `project_id REFERENCES projects (id)`, uma tarefa de Alfa aceita um projeto de Beta. A chave composta `(tenant_id, project_id)` recusa. A API responde 404 nos dois casos (projeto inexistente ou de outro tenant), sem revelar qual.
4. **Views leem como o dono.** Uma view criada por superusuário sem `security_invoker` mostra todos os tenants. `project_summaries` usa `WITH (security_invoker = true)`.
5. **Valor vazio depois do `SET LOCAL`.** Terminada a transação, `current_setting('app.tenant_id', true)` devolve `''`, não `NULL`. As políticas usam `NULLIF(..., '')` para isso virar "nenhuma linha" em vez de erro de conversão.
6. **`TRUNCATE` não passa pelas políticas.** A aplicação não recebe esse privilégio.
7. **Mover a linha para outro tenant.** `UPDATE ... SET tenant_id` com outro tenant esbarra no `WITH CHECK`.

## Decisões

- **RLS no banco, não filtro na aplicação.** O filtro fica num lugar só e vale para qualquer consulta feita com o papel da aplicação. As consultas da API não escrevem `WHERE tenant_id`, justamente para mostrar que o banco faz o trabalho.
- **`set_config(..., true)` dentro de transação.** Equivale a `SET LOCAL` e aceita parâmetro (`$1`), então o tenant nunca é concatenado no SQL.
- **Tenant vindo de token assinado.** Um parâmetro escolhido pelo cliente anularia o RLS. O token HMAC é simples de propósito; num sistema real viria de um provedor de identidade.
- **`tenant_id` com valor padrão lido da transação.** O `INSERT` da API não informa tenant, então não tem como mandar o errado. O `WITH CHECK` barra quem tentar.
- **SQL explícito, sem ORM.** Políticas e `set_config` ficam à vista, e nenhuma camada gera consulta por baixo.
- **Dono sem login, alcançado por `SET ROLE`.** Tabelas, views e políticas pertencem a um papel que não é superusuário. Com FORCE, até o seed precisa declarar o tenant.
- **Matriz gerada do resultado dos testes.** A tabela só diz "vê a linha" se o teste daquela célula rodou e passou.

## Testes

```bash
npm run db:up
npm test                           # matriz, armadilhas, API e token
npm run matrix                     # regrava a tabela acima
npm run lint && npm run typecheck
```

O setup dos testes aplica as migrations e recria o seed. No CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) o PostgreSQL 17 sobe como serviço, e outro job roda o gitleaks em todo o histórico.

## Limitações e próximos passos

- Token de demonstração sem rotação de chave, escopo ou revogação. Próximo passo: validar um JWT de um provedor de identidade e mapear a claim para o tenant.
- Um tenant por requisição. Usuário com acesso a vários tenants e papéis dentro do tenant ficam de fora.
- Sem medição do custo das políticas com volume. Vale rodar `EXPLAIN` com muitos tenants e revisar índices.
- Runner de migrations mínimo. Em projeto real, uma ferramenta com bloqueio e histórico.
- O admin local é superusuário. Em banco gerenciado, o usuário de migração precisaria receber `GRANT rls_owner`.

## Licença

[MIT](LICENSE)
