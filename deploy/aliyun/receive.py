"""Fixed SSH entry point on the KTV server. The release key may query or publish the app."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time

LIVE = Path('/root/ktv-demo')
RECEIVER = Path('/usr/local/libexec/ktv-release.py')
BACKUPS = Path('/root/ktv-release-backups')
COMPOSE = ['docker', 'compose']
IMAGE = 'ktv-demo-app'
PROXY = ['--resolve', '8.141.84.118:443:127.0.0.1', 'https://8.141.84.118/v2/app.js']
VERSION = re.compile(r'(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)')
ARCHIVE_LIMIT = 1024 ** 3


def install(key):
    if not re.fullmatch(r'ssh-ed25519 [A-Za-z0-9+/=]+', key):
        raise ValueError('无效的发布公钥')
    RECEIVER.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=str(RECEIVER.parent), delete=False) as target:
        target.write(Path(__file__).read_bytes())
    os.chmod(target.name, 0o644)
    os.replace(target.name, str(RECEIVER))
    auth = Path('/root/.ssh/authorized_keys')
    auth.parent.mkdir(mode=0o700, exist_ok=True)
    entry = 'restrict,command="/usr/bin/python3 {}" {} ktv-aliyun-release'.format(RECEIVER, key)
    with auth.open('a+') as stream:
        fcntl.flock(stream, fcntl.LOCK_EX)
        stream.seek(0)
        lines = stream.read().splitlines()
        if any(key in line and line != entry for line in lines):
            raise ValueError('发布公钥已有其他授权，请核对 authorized_keys')
        if entry not in lines:
            stream.write('\n' + entry + '\n')
        auth.chmod(0o600)


def output(*args):
    return subprocess.check_output(args, universal_newlines=True).strip()


def running_app():
    container = output(*COMPOSE, 'ps', '-q', 'app')
    version = output('docker', 'exec', container, 'node', '-p', "require('./package.json').version")
    if not VERSION.fullmatch(version):
        raise ValueError('线上版本号无效')
    return container, version


def check_space(directory, additional=0):
    # SQLite runs as an unprivileged user and cannot use root's reserved blocks.
    disk = os.statvfs(str(directory))
    if disk.f_bavail * disk.f_frsize < additional + 512 * 1024 ** 2:
        raise RuntimeError('发布空间不足，需为运行服务至少保留 512 MiB')


def receive(work, digest):
    package = work / 'upload.tar.gz'
    checksum = hashlib.sha256()
    with package.open('wb') as out:
        for block in iter(lambda: sys.stdin.buffer.read(1024 * 1024), b''):
            if out.tell() + len(block) > ARCHIVE_LIMIT:
                raise ValueError('部署包超过大小限制')
            check_space(work, len(block))
            checksum.update(block)
            out.write(block)
    if checksum.hexdigest() != digest:
        raise ValueError('上传不完整或部署包哈希不一致')
    size = 0
    with tarfile.open(str(package), 'r|gz') as archive:
        for item in archive:
            path = Path(item.name)
            if path.is_absolute() or '..' in path.parts or path.parts[:1] != ('ktv-demo',):
                raise ValueError('无效的归档路径')
            if item.isdir():
                continue
            if not item.isfile():
                raise ValueError('发布包只接受普通文件')
            size += item.size
            if size > 2 * ARCHIVE_LIMIT:
                raise ValueError('解包超过大小限制')
            if path.parts[1:2] != ('app',) and path.parts[1:] != ('CHANGELOG.md',):
                continue
            check_space(work, item.size)
            dest = work / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            with dest.open('xb') as out:
                shutil.copyfileobj(archive.extractfile(item), out)
    package.unlink()
    return work / 'ktv-demo'


def health(container, version):
    check = """const version=require('./package.json').version;
    (async()=>{if(version!==process.argv[1]) throw Error('version');
      for(const [path,status] of [['/',200],['/assets/scene.json',200],['/api/me',401]]){
        if((await fetch('http://127.0.0.1:4173'+path,{signal:AbortSignal.timeout(3000)})).status!==status) throw Error(path);
      }
    })().catch(()=>process.exit(1));"""
    for _ in range(15):
        if subprocess.call(['docker', 'exec', container, 'node', '-e', check, version]) == 0:
            return
        time.sleep(1)
    raise RuntimeError('应用健康检查失败')


def snapshot(container, directory):
    inside = '/tmp/' + directory.name + '.sqlite'
    script = """const {DatabaseSync}=require('node:sqlite');
    const db=new DatabaseSync(process.env.KTV_DATABASE);
    db.exec("VACUUM INTO '"+process.argv[1]+"'");
    db.close();
    const copy=new DatabaseSync(process.argv[1],{readOnly:true});
    if(copy.prepare('PRAGMA quick_check').get().quick_check!=='ok')process.exit(1);"""
    backup = directory / 'rooms.sqlite'
    try:
        subprocess.check_call(['docker', 'exec', container, 'node', '-e', script, inside])
        subprocess.check_call(['docker', 'cp', container + ':' + inside, str(backup)])
        backup.chmod(0o600)
    finally:
        subprocess.check_call(['docker', 'exec', container, 'rm', '-f', inside])


def start_app(image, version):
    subprocess.check_call(['docker', 'tag', image, IMAGE + ':latest'])
    subprocess.check_call(COMPOSE + ['up', '-d', '--no-deps', '--no-build', '--force-recreate', 'app'])
    container = output(*COMPOSE, 'ps', '-q', 'app')
    if output('docker', 'inspect', '-f', '{{.Image}}', container) != output('docker', 'image', 'inspect', '-f', '{{.Id}}', image):
        raise RuntimeError('运行镜像与目标镜像不一致')
    health(container, version)


def deploy(bundle, digest):
    app = bundle / 'app'
    version = json.loads((app / 'package.json').read_text())['version']
    if not VERSION.fullmatch(version) or (bundle / 'CHANGELOG.md').read_text().splitlines()[0] != '## ' + version:
        raise ValueError('版本号与更新日志不一致')
    old_container, old_version = running_app()
    candidate = IMAGE + ':release-' + digest
    old_image = output('docker', 'inspect', '-f', '{{.Image}}', old_container)
    if version == old_version and output('docker', 'inspect', '-f', '{{index .Config.Labels "ktv.archive"}}', old_container) == digest:
        return
    if tuple(map(int, version.split('.'))) <= tuple(map(int, old_version.split('.'))):
        raise ValueError('只能发布更高的版本')
    if (app / 'Dockerfile').read_bytes() != (LIVE / 'app/Dockerfile').read_bytes():
        raise ValueError('Dockerfile 变更需由管理员审核')
    # Allow for the Docker build context and new image layers on this host.
    app_bytes = sum(path.stat().st_size for path in app.rglob('*') if path.is_file())
    check_space(LIVE, 3 * app_bytes)
    subprocess.check_call(['docker', 'build', '--label', 'ktv.archive=' + digest, '-t', candidate, str(app)])
    test = output('docker', 'run', '-d', '-e', 'KTV_DATABASE=:memory:', candidate)
    try:
        health(test, version)
    finally:
        subprocess.check_call(['docker', 'rm', '-f', test])
    BACKUPS.mkdir(mode=0o700, exist_ok=True)
    previous = Path(tempfile.mkdtemp(prefix='before-' + version + '-', dir=str(BACKUPS)))
    check_space(LIVE)
    snapshot(old_container, previous)
    check_space(LIVE)
    (previous / 'image').write_text(old_image + '\n')
    subprocess.check_call(['docker', 'tag', old_image, IMAGE + ':before-' + version])
    (LIVE / 'app').rename(previous / 'app')
    try:
        app.rename(LIVE / 'app')
        start_app(candidate, version)
        # Check the public-facing proxy before committing the switch.
        proxied = subprocess.check_output(['curl', '-fsS', '--retry', '3', '--max-time', '10'] + PROXY)
        if proxied != (LIVE / 'app/v2/app.js').read_bytes():
            raise RuntimeError('代理返回的应用文件与发布包不一致')
        os.replace(str(bundle / 'CHANGELOG.md'), str(LIVE / 'CHANGELOG.md'))
    except BaseException:
        if (LIVE / 'app').exists():
            (LIVE / 'app').rename(app)
        (previous / 'app').rename(LIVE / 'app')
        start_app(old_image, old_version)
        raise
    print('已发布 {}，回滚文件保存在 {}'.format(version, previous))


def main():
    if len(sys.argv) == 3 and sys.argv[1] == 'install' and 'SSH_ORIGINAL_COMMAND' not in os.environ:
        install(sys.argv[2])
        return
    os.chdir(str(LIVE))
    command = os.environ.get('SSH_ORIGINAL_COMMAND', '')
    if command == 'status':
        print(running_app()[1])
        return
    match = re.fullmatch(r'publish ([0-9a-f]{64})', command)
    if not match:
        sys.exit('发布密钥仅允许 status 和 publish')
    with open('/run/lock/ktv-app-release.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(prefix='ktv-publish-', dir='/root') as directory:
            os.umask(0o022)
            bundle = receive(Path(directory), match.group(1))
            deploy(bundle, match.group(1))


if __name__ == '__main__':
    main()
