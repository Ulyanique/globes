import { createServer } from 'vite';

/** Runs a callback with a Vite SSR module loader configured for this repo. */
export async function withVite(fn) {
  const server = await createServer({
    logLevel: 'error',
    server: { middlewareMode: true },
    appType: 'custom',
  });
  try {
    return await fn((id) => server.ssrLoadModule(id));
  } finally {
    await server.close();
  }
}
