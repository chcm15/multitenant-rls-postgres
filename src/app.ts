import Fastify, { type FastifyInstance, type FastifyPluginAsync } from 'fastify';
import type pg from 'pg';
import { ZodError } from 'zod';
import { projectRoutes } from './routes/projects.js';
import { taskRoutes } from './routes/tasks.js';
import { tenantFromAuthorization } from './token.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Tenant taken from the signed token. Never from a header, query or body the client controls. */
    tenantId: string;
  }
}

export interface AppOptions {
  pool: pg.Pool;
  tokenSecret: string;
  logger?: boolean;
}

export function buildApp({ pool, tokenSecret, logger = false }: AppOptions): FastifyInstance {
  const app = Fastify({ logger });
  app.decorateRequest('tenantId', '');

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: 'requisição inválida', details: error.issues.map((i) => i.message) });
    }
    // Client errors raised by Fastify itself, such as a malformed JSON body.
    const status = (error as { statusCode?: unknown }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.code(status).send({ error: 'requisição inválida' });
    }
    request.log.error(error);
    return reply.code(500).send({ error: 'erro interno' });
  });

  app.get('/health', () => ({ status: 'ok' }));

  // Every route registered inside this plugin requires a valid token.
  const tenantScoped: FastifyPluginAsync = async (scope) => {
    scope.addHook('onRequest', async (request, reply) => {
      const tenantId = tenantFromAuthorization(request.headers.authorization, tokenSecret);
      if (!tenantId) return reply.code(401).send({ error: 'token ausente ou inválido' });
      request.tenantId = tenantId;
    });
    await scope.register(projectRoutes, { pool });
    await scope.register(taskRoutes, { pool });
  };
  void app.register(tenantScoped);

  return app;
}
