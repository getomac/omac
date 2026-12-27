// omac — the live front of a worktree's preview (`omac serve --dev`, docs/ARCHITECTURE.md « Dans un worktree »):
// Vite in middleware mode on the Core's own HTTP server, so a change in web/src
// shows by hot reload, on the one port. Imported by server.ts only in a preview:
// the real `omac serve` serves web/dist and does not depend on Vite.
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export type DevFront = {
  page: (url: string, html?: string) => Promise<string>;
  handle: (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void;
};

type ViteModule = {
  createServer: (config: object) => Promise<{
    transformIndexHtml: (url: string, html: string) => Promise<string>;
    middlewares: DevFront['handle'];
  }>;
};

export async function startDevFront(web: string, server: http.Server): Promise<DevFront | null> {
  const entry = process.env.OMAC_SERVE_VITE || [web, path.dirname(web)].map((folder) => path.join(folder, 'node_modules', 'vite', 'dist', 'node', 'index.js')).find((file) => fs.existsSync(file)) || '';
  if (!fs.existsSync(entry)) {
    console.error('omac serve: no Vite in node_modules, serving web/dist');
    return null;
  }
  const { createServer } = (await import(pathToFileURL(entry).href)) as ViteModule;
  const vite = await createServer({
    root: web,
    configFile: path.join(web, 'vite.config.ts'),
    appType: 'custom',
    clearScreen: false,
    server: { middlewareMode: true, allowedHosts: true, hmr: { server } },
  });
  return {
    page: async (url, html = 'index.html') => vite.transformIndexHtml(url, fs.readFileSync(path.join(web, html), 'utf-8')),
    handle: vite.middlewares,
  };
}
