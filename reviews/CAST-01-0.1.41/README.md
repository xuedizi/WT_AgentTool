# CAST-01 十人分批与问好后直接邀请

本次送审以受邀包厢的 0.1.40 应用为基线，目标版本 0.1.41。公开主分支仍是 0.1.2，缺少集体问好、换批、排队及十一人名单。[增量补丁](cast.patch)在 0.1.40 的 app 目录应用。合并此评审记录不会改动公开旧版应用。这里不提供受限角色素材或部署包。

## 评审重点

- server/experience.js 和 src/lounge-program.js 在每次新邀约或轮到下一席时排除已绑定者，再按名单顺序每十人分批。十一位均可选时先十后一，换批可以循环。没有其他人选时隐藏换批并由服务端拒绝换批。已开始的名单在成员离席时保持不变。
- 仅在座发起人能选本批一位。服务端从 greeting.endsAt 起接受 companion.choose，到 expiresAt 失效。首句之前的 300 毫秒停顿也能选，候选无需先发言。保留批次、占用、重试和过期校验。readyAt 保留末句结束时刻，之后仍留 60 秒。旧存档无 greeting 时沿用 readyAt。HTTP、WS 无新增字段或命令，无数据库迁移。旧页面需刷新才能使用提前选择。
- v2/lounge.js 和 v2/companion-speech.js 让场景及名单同时开放，五至十人复用已有四声部问好。选定后沿用全房快照结束本批语音和字幕。v2/scene-frame.js、src/babylon-renderer.js 和 v2/style.css 调整横竖屏队列视野、退场动作和字幕位置。
- 回退前让进行中的批次结束，按既有发布流程恢复上一版应用并刷新页面，保留房间数据库。

## 隔离复验

持有 0.1.40 发布包的维护者可用以下命令在临时目录重放。使用 Node.js 22.13 或更新版本。测试只写内存库和临时数据库。

```sh
set -eu
review="$PWD/reviews/CAST-01-0.1.41"
tmp=$(mktemp -d)
tar -xzf "$KTV_040_ARCHIVE" -C "$tmp" ktv-demo/app
cd "$tmp/ktv-demo/app"
git apply --check "$review/cast.patch"
git apply "$review/cast.patch"
mkdir -p tests
cp "$review/cast.test.mjs" tests/
node --test tests/cast.test.mjs
```

[双端回归](v2-cast-smoke.mjs)在有应用依赖的隔离工作区中运行。将脚本放在 scripts/ 目录，使用本机 Chrome 和 playwright-core，KTV_SMOKE_URL 只允许本机地址。加 --interrupt 测首句期间连点末位，检查两端录音停止和单次绑定。不加参数测完整介绍、推荐与邀请。手机尺寸为桌面模拟。
