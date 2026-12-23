import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { backendPython, ensureBackend } from './scripts/dev-backend.mjs';

const repoRoot = resolve(__dirname, '../..');
function dashboardBackendPlugin(backendUrl: string): Plugin {
  return {
    name: 'betalens-dashboard-backend',
    apply: 'serve',
    async configureServer(server) {
      const endpoint = new URL(backendUrl);
      const stop = await ensureBackend({
        url: backendUrl,
        command: backendPython(repoRoot),
        args: ['-m', 'uvicorn', 'dashboard.backend.main:app', '--host', endpoint.hostname,
          '--port', endpoint.port || (endpoint.protocol === 'https:' ? '443' : '80')],
        cwd: repoRoot,
      });
      const onInterrupt = () => { stop(); process.exit(); };
      process.once('exit', stop);
      process.once('SIGINT', onInterrupt);
      process.once('SIGTERM', onInterrupt);
      server.httpServer?.once('close', () => {
        stop();
        process.removeListener('exit', stop);
        process.removeListener('SIGINT', onInterrupt);
        process.removeListener('SIGTERM', onInterrupt);
      });
    }
  };
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, __dirname, 'DASHBOARD_'), ...process.env };
  const backendHost = env.DASHBOARD_BACKEND_HOST || '127.0.0.1';
  const backendPort = env.DASHBOARD_BACKEND_PORT || '8000';
  const backendUrl = env.DASHBOARD_BACKEND_URL || `http://${backendHost}:${backendPort}`;
  return {
    plugins: [react(), dashboardBackendPlugin(backendUrl)],
    server: { proxy: { '/api': backendUrl } }
  };
});
