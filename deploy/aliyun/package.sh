#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
mkdir -p work/releases
staging=work/releases/.packaging
if ! mkdir "$staging"; then
  echo '无法创建发布工作目录，请检查是否已有打包任务正在运行。' >&2
  exit 1
fi
committing=false
cleanup() {
  # Once the archive is renamed, all three project files already match it.
  if [ "$committing" = true ] && [ -f "$staging/ktv-demo.tar.gz" ]; then
    for file in package.json package-lock.json CHANGELOG.md; do
      mv -f "$staging/original/$file" "$file"
    done
  fi
  rm -rf "$staging"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

bundle="$staging/ktv-demo"
mkdir -p "$bundle/app/scripts" "$staging/original"
cp -p package.json package-lock.json CHANGELOG.md "$staging/original/"
node scripts/release-notes.mjs "$staging"
npm run verify:assets -- --require-invited
npm run build
node scripts/verify-companion-runtime.mjs --published --delivery
cp -R dist/. "$bundle/app/"
cp -R server "$bundle/app/"
cp scripts/serve.mjs scripts/server-handler.mjs scripts/public-assets.mjs "$bundle/app/scripts/"
cp deploy/aliyun/Dockerfile "$bundle/app/"
cp deploy/aliyun/compose.yaml deploy/aliyun/Caddyfile deploy/aliyun/Caddyfile.ip deploy/aliyun/enable-voice.py deploy/aliyun/enable-livekit.py deploy/aliyun/README.md "$bundle/"
COPYFILE_DISABLE=1 tar -czf "$staging/ktv-demo.tar.gz" --exclude=.DS_Store -C "$staging" ktv-demo
for file in package.json package-lock.json CHANGELOG.md; do
  if ! cmp -s "$file" "$staging/original/$file"; then
    echo "$file 在打包期间已修改，请重新发布。" >&2
    exit 1
  fi
done
committing=true
mv -f "$bundle/app/package.json" package.json
mv -f "$bundle/app/package-lock.json" package-lock.json
mv -f "$staging/CHANGELOG.md" CHANGELOG.md
mv -f "$staging/ktv-demo.tar.gz" work/releases/ktv-demo.tar.gz
echo '部署包已生成：work/releases/ktv-demo.tar.gz'
cat "$bundle/CHANGELOG.md"
