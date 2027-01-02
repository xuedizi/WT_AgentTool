# SHOW-01 贝贝独舞、轮舞加时与抛裙

[源码补丁](show.patch)以受邀版 [0.1.42](../CAST-01-0.1.42/README.md) 为基线，包含 0.1.43 的 7 个源码文件差异。公开应用保持 0.1.2。补丁不改版本号，不附模型、音频、房间数据或部署包。

## 行为与边界

- 服务端将贝贝独舞和轮舞中的个人舞段延长到 31 秒。双人舞仍为 24 秒，其他人的时长保持不变。重复确认音频就绪不会重复加时。
- 客户端按房间时间计算服装、飞行轨迹和镜头。跨席点舞时，裙子落向选中贝贝的顾客。晚进房直接显示当前进度，跳过舞段或双人舞时不触发。材质未就绪时保留原装，退场后还原网格。
- 发布清单新增两个前端模块。HTTP、WebSocket 和数据库结构保持不变。回退时在演出结束后恢复 0.1.42 应用并刷新页面。

## 隔离复验

在仓库根目录运行，使用 Node.js 22.13 或更高版本。将 `KTV_042_ARCHIVE` 指向有权使用的受邀版 0.1.42 发布包。临时目录需位于仓库外。

```sh
set -eu
review="$PWD/reviews/SHOW-01-0.1.43"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
tar -xzf "$KTV_042_ARCHIVE" -C "$tmp" ktv-demo/app
cd "$tmp/ktv-demo/app"
git apply --check "$review/show.patch"
git apply "$review/show.patch"
mkdir -p tests
cp "$review/show.test.mjs" "$review/rig.test.mjs" tests/
node --test tests/show.test.mjs tests/rig.test.mjs
```

[排期与场景测试](show.test.mjs)覆盖曲目余量、重复就绪、发布清单、跳段、跨席目标、十席视角和离房。[骨骼测试](rig.test.mjs)用 Babylon.js NullEngine 导入包内模型，模拟材质就绪，检查三种顾客造型的落点与网格恢复。

本次在 macOS 27.3 arm64、Node.js 23.9.0 下重放，6 项测试通过。补丁应用后的 7 个源码文件与受邀版 0.1.43 发布包逐字节一致。未复测浏览器画面、手机真机、异网多人或生产环境。
