import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export function backendPython(repoRoot, platform = process.platform) {
  const python = resolve(repoRoot, platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
  return existsSync(python) ? python : platform === 'win32' ? 'python' : 'python3';
}

async function healthy(url, timeoutMs) {
  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(Math.max(1, timeoutMs)) });
    return response.ok && (await response.json()).status === 'ok';
  } catch {
    return false;
  }
}

export async function ensureBackend({ url, command, args, cwd, timeoutMs = 30000 }) {
  if (await healthy(url, 1000)) return () => {};
  const child = spawn(command, args, { cwd, stdio: 'inherit', windowsHide: true });
  let failure;
  child.once('error', error => { failure = error.message; });
  child.once('exit', (code, signal) => { failure = `exit ${code ?? signal}`; });
  const stop = () => { if (child.exitCode === null && !child.killed) child.kill(); };
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      if (failure) throw new Error(failure);
      if (await healthy(url, Math.min(1000, deadline - Date.now()))) {
        if (failure) throw new Error(failure);
        return stop;
      }
      await new Promise(done => setTimeout(done, 100));
    }
    throw new Error(`health check timed out after ${timeoutMs} ms`);
  } catch (error) {
    stop();
    throw new Error(`Dashboard backend ${url} failed: ${error.message}. Check the backend log above. If the port is occupied, set DASHBOARD_BACKEND_PORT to a free port in dashboard/frontend/.env.local.`);
  }
}
