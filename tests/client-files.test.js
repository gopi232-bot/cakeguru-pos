// R145: the staff client is split into screen files (public/app/). These keep the split safe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createHubGuard } from '../server/hub-guard.js';
import { screenFiles } from './helpers/client.mjs';

const read = f => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const onDisk = readdirSync(new URL('../public/app/', import.meta.url)).map(f => `app/${f}`);

test('R145 every screen file is loaded by app.js, kept for offline use, and served by the BakeWise cloud', () => {
  assert.deepEqual([...onDisk].sort(), screenFiles().sort());
  const shell = read('sw.js');
  const { guard } = createHubGuard({ SYNC_ROLE: 'hub', HUB_PUBLIC: '1' });
  for (const f of onDisk) {
    assert.ok(shell.includes(`'/${f}'`), `${f} is missing from SHELL in sw.js`);
    let served = false;
    guard({ method: 'GET', path: `/${f}`, hostname: 'x', headers: {} }, {}, () => (served = true));
    assert.ok(served, `${f} is not allowed on the cloud (server/hub-guard.js)`);
  }
});

test('R145 a name one screen file takes from another is really there', () => {
  for (const f of ['app.js', ...onDisk])
    for (const [, names, from] of read(f).matchAll(/^import \{([^}]*)\} from '(\.[^']+)';/gm)) {
      const target = new URL(from, new URL(`../public/${f}`, import.meta.url));
      const text = readFileSync(target, 'utf8');
      for (const n of names
        .split(',')
        .map(x => x.trim())
        .filter(Boolean))
        assert.match(
          text,
          new RegExp(`^export (async )?(function|const|let) ${n.replace(/\$/g, '\\$')}(?![\\w$])|^export const [^;]*[ ,]${n.replace(/\$/g, '\\$')} =`, 'm'),
          `${f} takes ${n} from ${from}`,
        );
    }
});

test('R145 the basic helpers depend on no screen, so they are ready before any screen loads', () => {
  for (const f of ['app/basics.js', 'app/report-lists.js']) assert.doesNotMatch(read(f), /^import /m, f);
});
