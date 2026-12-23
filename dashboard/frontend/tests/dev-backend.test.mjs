import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { backendPython, ensureBackend } from '../scripts/dev-backend.mjs';

async function listener(t, body = { status: 'ok' }) {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function freeUrl(t) {
  const { server, url } = await listener(t);
  await new Promise(done => server.close(done));
  return url;
}

test('selects the repository virtual environment on Linux and Windows without activation', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dashboard-backend-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [platform, relative] of [['linux', '.venv/bin/python'], ['win32', '.venv/Scripts/python.exe']]) {
    const path = join(root, relative);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, '');
    assert.equal(backendPython(root, platform), path);
  }
});

test('reuses an existing healthy backend and leaves it alive on cleanup', async t => {
  const { url } = await listener(t);
  const stop = await ensureBackend({ url, command: 'must-not-be-spawned', args: [] });
  stop();
  assert.equal((await fetch(`${url}/api/health`)).status, 200);
});

test('starts a backend, waits for health and stops its owned process', async t => {
  const url = await freeUrl(t);
  const code = `require('node:http').createServer((q,r)=>{r.end(JSON.stringify({status:'ok'}))}).listen(${new URL(url).port},'127.0.0.1')`;
  const stop = await ensureBackend({ url, command: process.execPath, args: ['-e', code], timeoutMs: 3000 });
  t.after(stop);
  assert.equal((await (await fetch(`${url}/api/health`)).json()).status, 'ok');
  stop();
  let stopped = false;
  for (let i = 0; i < 30; i++) {
    try { await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(100) }); }
    catch { stopped = true; break; }
    await new Promise(done => setTimeout(done, 30));
  }
  assert.ok(stopped);
});

test('an occupied port with a different response fails with an actionable error', async t => {
  const { url } = await listener(t, { service: 'another app' });
  const code = `require('node:http').createServer().listen(${new URL(url).port},'127.0.0.1')`;
  await assert.rejects(ensureBackend({ url, command: process.execPath, args: ['-e', code], timeoutMs: 3000 }), /exit 1.*DASHBOARD_BACKEND_PORT/);
});

test('a missing interpreter fails promptly', async t => {
  const url = await freeUrl(t);
  await assert.rejects(ensureBackend({ url, command: '/nonexistent/dashboard-python', args: [], timeoutMs: 3000 }), /ENOENT.*DASHBOARD_BACKEND_PORT/);
});

test('a backend that never becomes healthy times out and is stopped', async t => {
  const url = await freeUrl(t);
  await assert.rejects(ensureBackend({ url, command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], timeoutMs: 200 }), /health check timed out/);
});
