#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

host=root@8.141.84.118
key="$HOME/.ssh/ktv-aliyun-release"
socket="$HOME/.ssh/ktv-release.sock"
archive=work/releases/ktv-demo.tar.gz
ssh_opts=(-o StrictHostKeyChecking=yes -o ConnectTimeout=10)
release_ssh=(ssh "${ssh_opts[@]}" -S none -o BatchMode=yes -o IdentitiesOnly=yes -i "$key" "$host")

setup() {
  install -d -m 700 "$HOME/.ssh"
  if [[ ! -f "$key" ]]; then
    ssh-keygen -q -t ed25519 -N '' -f "$key" -C ktv-aliyun-release
  fi
  local pub admin_opts=()
  pub=$(ssh-keygen -y -f "$key" | awk '{print $1, $2}')
  [[ "$pub" =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+$ ]]
  if ssh -S "$socket" -O check "$host" >/dev/null 2>&1; then
    admin_opts=(-S "$socket" -o BatchMode=yes)
  fi
  # The administrator authenticates once. Only this fixed receiver can use the new key.
  ssh "${ssh_opts[@]}" "${admin_opts[@]}" "$host" "set -eu
    umask 077
    tmp=\$(mktemp)
    trap 'rm -f \"\$tmp\"' EXIT
    cat > \"\$tmp\"
    python3 \"\$tmp\" install '$pub'" < deploy/aliyun/receive.py
  "${release_ssh[@]}" status
}

verify_public() {
  python3 - "$archive" <<'PY'
import hashlib, subprocess, sys, tarfile
paths = {'/': 'index.html', '/v2/': 'v2/index.html', '/v2/app.js': 'v2/app.js',
         '/v2/lounge.js': 'v2/lounge.js', '/assets/scene.json': 'assets/scene.json'}
with tarfile.open(sys.argv[1], 'r|gz') as bundle:
    for entry in bundle:
        for url, path in list(paths.items()):
            if entry.name == 'ktv-demo/app/' + path:
                expected = bundle.extractfile(entry).read()
                actual = subprocess.check_output(['curl', '-fsS', '--retry', '3', '--max-time', '20',
                    '-H', 'Cache-Control: no-cache', 'https://8.141.84.118' + url])
                if hashlib.sha256(expected).digest() != hashlib.sha256(actual).digest():
                    sys.exit('公网文件与发布包不一致 ' + url)
                del paths[url]
if paths:
    sys.exit('部署包缺少文件 ' + ', '.join(paths.values()))
print('公网首页、包厢入口、前端模块及场景清单与部署包一致。')
PY
}

case "${1:-publish}" in
  setup) setup; exit ;;
  status) "${release_ssh[@]}" status; exit ;;
  verify|publish) ;;
  *) echo '用法：release.sh [setup|status|publish|verify]' >&2; exit 2 ;;
esac

mode=${1:-publish}
online=$("${release_ssh[@]}" status)
if [[ "$mode" == publish ]] && grep -Eq '^## 未发布[[:space:]]*$' CHANGELOG.md; then
  npm run check
  npm test
  sh deploy/aliyun/package.sh
fi
# package.sh replaces the archive by rename. Pin the checked bytes through upload and verification.
pinned=$(mktemp -d work/releases/.publish.XXXXXXXX)
trap 'rm -rf "$pinned"' EXIT
ln "$archive" "$pinned/bundle.tar.gz"
archive="$pinned/bundle.tar.gz"
version=$(node -p "require('./package.json').version")
packed=$(tar -xOzf "$archive" ktv-demo/app/package.json | node -p "JSON.parse(require('fs').readFileSync(0)).version")
[[ "$packed" == "$version" ]] || { echo '部署包与项目版本不一致' >&2; exit 1; }
if [[ "$mode" == publish && "$online" != "$version" ]]; then
  digest=$(shasum -a 256 "$archive" | awk '{print $1}')
  "${release_ssh[@]}" "publish $digest" < "$archive"
fi
online=$("${release_ssh[@]}" status)
[[ "$online" == "$version" ]] || { echo "线上版本 $online 与目标 $version 不一致" >&2; exit 1; }
verify_public
echo "阿里云线上版本 $online"
