# Matriz de isolamento

Cada caso roda como `rls_app`, numa transação desfeita no fim. A sessão é do tenant Alfa, exceto em "sem tenant".
A linha alvo é de Alfa (mesmo tenant), de Beta (outro tenant) ou de Alfa sem tenant declarado.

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
