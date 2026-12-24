import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { serve } from '../src/serve.ts';

test('serve answers local requests only, and only files in its folder', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tr-serve-'));
  await mkdir(join(dir, 'site'));
  await writeFile(join(dir, 'site', 'data.json'), '{}');
  await writeFile(join(dir, 'secret.json'), '{}');
  const server = await serve(join(dir, 'site'), 0);
  const { port, address } = server.address() as AddressInfo;
  const status = (path: string, host: string) =>
    new Promise<number | undefined>((done, fail) => {
      const req = request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
        res.resume();
        done(res.statusCode);
      });
      req.on('error', fail).end();
    });
  try {
    assert.equal(address, '127.0.0.1');
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, 'LOCALHOST'])
      assert.equal(await status('/data.json', host), 200, host);
    for (const host of [
      `evil.example:${port}`,
      'localhost.evil.example',
      '127.0.0.1.evil.example',
      'evil.example/localhost',
    ])
      assert.equal(await status('/data.json', host), 403, host);
    assert.equal(await status('/..%2fsecret.json', 'localhost'), 403);
    assert.equal(await status('/missing', 'localhost'), 404);
  } finally {
    server.close();
  }
});
