import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const archive = 'ktv-demo.tar.gz';
const current = 'ktv-demo-0.1.43.tar.gz';
const old = 'ktv-demo-0.1.9.tar.gz';

async function fixture(t, bundle = archive) {
  const root = await mkdtemp(join(tmpdir(), 'ktv-publish-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const releases = join(root, 'work/releases');
  const bin = join(root, 'bin');
  for (const dir of ['bin', 'work/releases', 'deploy/aliyun', 'ktv-demo/app/v2', 'ktv-demo/app/assets']) {
    await mkdir(join(root, dir), { recursive: true });
  }
  await cp(new URL('../deploy/aliyun/release.sh', import.meta.url), join(root, 'deploy/aliyun/release.sh'));
  await writeFile(join(root, 'CHANGELOG.md'), '## 0.1.43\n');
  for (const path of ['package.json', 'ktv-demo/app/package.json']) {
    await writeFile(join(root, path), JSON.stringify({ version: '0.1.43' }));
  }
  for (const path of ['index.html', 'v2/index.html', 'v2/app.js', 'v2/lounge.js', 'assets/scene.json']) {
    await writeFile(join(root, 'ktv-demo/app', path), 'ok');
  }
  await run('tar', ['-czf', join(releases, bundle), 'ktv-demo/app'], {
    cwd: root, env: { ...process.env, COPYFILE_DISABLE: '1' }
  });
  await writeFile(join(releases, old), 'previous');
  await writeFile(join(bin, 'ssh'), `#!/bin/bash
set -eu
case "\${!#}" in
  status)
    if [[ -f published && "$scenario" != stale ]]; then echo 0.1.43; else echo 0.1.9; fi ;;
  "publish "*)
    cat >/dev/null
    [[ "$scenario" != interrupted ]] || exit 17
    if [[ "$scenario" == replaced ]]; then
      echo newer > next.tar.gz
      mv next.tar.gz work/releases/ktv-demo.tar.gz
    fi
    touch published ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
  await writeFile(join(bin, 'curl'), `#!/bin/sh
if [ "$scenario" = mismatch ]; then printf wrong; else printf ok; fi
`, { mode: 0o755 });
  const release = (mode = 'publish', scenario = '') => run('bash', ['deploy/aliyun/release.sh', mode], {
    cwd: root, env: { ...process.env, HOME: root, PATH: bin + ':' + process.env.PATH, scenario }
  });
  return { releases, release, list: async () => (await readdir(releases)).sort() };
}

test('发布通过后按版本清理旧包，保留同一份最新包和其他文件', async t => {
  const { releases, release, list } = await fixture(t);
  const keep = ['ktv-demo-0.1.44.tar.gz', 'ktv-demo-0.1.8.tar.gz.bak', 'ktv-demo-0.1.8.png'];
  for (const name of [...keep, 'ktv-demo-0.1.42.tar.gz', 'ktv-demo-0.0.99.tar.gz']) {
    await writeFile(join(releases, name), name);
  }
  const dir = 'ktv-demo-0.1.6.tar.gz';
  const link = 'ktv-demo-0.1.7.tar.gz';
  await mkdir(join(releases, dir));
  await symlink(archive, join(releases, link));
  await release();
  assert.deepEqual(await list(), [...keep, dir, link, archive, current].sort());
  assert.equal((await stat(join(releases, archive))).ino, (await stat(join(releases, current))).ino);
  await writeFile(join(releases, old), 'previous');
  await release('verify');
  assert.ok((await list()).includes(old));
  await release();
  assert.ok(!(await list()).includes(old));
});

test('只有版本包时可以重新发布并恢复固定包名', async t => {
  const { releases, release, list } = await fixture(t, current);
  await release();
  assert.deepEqual(await list(), [current, archive]);
  assert.equal((await stat(join(releases, archive))).ino, (await stat(join(releases, current))).ino);
});

test('上传中断、线上版本不符或公网校验失败均保留旧包', async t => {
  const { release, list } = await fixture(t);
  for (const [scenario, error] of [
    ['interrupted', { code: 17 }],
    ['stale', /线上版本 0.1.9 与目标 0.1.43 不一致/],
    ['mismatch', /公网文件与发布包不一致/]
  ]) {
    await assert.rejects(release('publish', scenario), error);
    assert.deepEqual(await list(), [old, archive]);
  }
});

test('部署期间固定包名被替换时仅告警，保护新包与旧包', async t => {
  const { releases, release, list } = await fixture(t);
  const { stderr } = await release('publish', 'replaced');
  assert.match(stderr, /线上发布已成功，本地部署包清理未完成/);
  assert.deepEqual(await list(), [old, archive]);
  assert.equal(await readFile(join(releases, archive), 'utf8'), 'newer\n');
});
