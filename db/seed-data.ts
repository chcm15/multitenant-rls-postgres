// Synthetic data for three fictitious tenants. Fixed ids keep tests and demo
// tokens predictable.

export interface SeedTask {
  id: string;
  title: string;
  done: boolean;
}

export interface SeedProject {
  id: string;
  name: string;
  tasks: SeedTask[];
}

export interface SeedTenant {
  id: string;
  slug: string;
  name: string;
  projects: SeedProject[];
}

export const TENANTS: readonly SeedTenant[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'alfa',
    name: 'Equipe Alfa',
    projects: [
      {
        id: '10000000-0000-4000-8000-000000000001',
        name: 'Planejamento trimestral',
        tasks: [
          { id: '1a000000-0000-4000-8000-000000000001', title: 'Levantar metas da equipe', done: true },
          { id: '1a000000-0000-4000-8000-000000000002', title: 'Revisar orçamento', done: false },
        ],
      },
      {
        id: '10000000-0000-4000-8000-000000000002',
        name: 'Inventário do almoxarifado',
        tasks: [{ id: '1a000000-0000-4000-8000-000000000003', title: 'Contar itens das prateleiras', done: false }],
      },
    ],
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    slug: 'beta',
    name: 'Equipe Beta',
    projects: [
      {
        id: '20000000-0000-4000-8000-000000000001',
        name: 'Mudança de sala',
        tasks: [
          { id: '2a000000-0000-4000-8000-000000000001', title: 'Separar caixas', done: false },
          { id: '2a000000-0000-4000-8000-000000000002', title: 'Etiquetar equipamentos', done: false },
        ],
      },
    ],
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    slug: 'gama',
    name: 'Equipe Gama',
    projects: [
      {
        id: '30000000-0000-4000-8000-000000000001',
        name: 'Treinamento de novos colegas',
        tasks: [
          { id: '3a000000-0000-4000-8000-000000000001', title: 'Preparar material de boas-vindas', done: true },
          { id: '3a000000-0000-4000-8000-000000000002', title: 'Agendar sessões', done: false },
        ],
      },
    ],
  },
];

export function tenantBySlug(slug: string): SeedTenant | undefined {
  return TENANTS.find((tenant) => tenant.slug === slug);
}
