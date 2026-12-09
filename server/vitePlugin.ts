/** Serves /api/sync from the Vite dev and preview servers, so local runs and tests need no second process. */
import type { Plugin } from 'vite';
import { createHandler } from './syncServer';

export function syncApi(): Plugin {
  const handler = createHandler();
  const mount = (middlewares: { use: (path: string, fn: (req: never, res: never) => void) => void }) =>
    middlewares.use('/api/sync', (req, res) => void handler(req, res));
  return {
    name: 'suki-sync-api',
    // Block bodies on purpose: a function returned from these hooks would run as a post-hook.
    configureServer(server) {
      mount(server.middlewares as never);
    },
    configurePreviewServer(server) {
      mount(server.middlewares as never);
    },
  };
}
