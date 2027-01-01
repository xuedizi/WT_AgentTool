# CAST-01 本批佳丽准备进度和一字队列

受邀应用的基线为 0.1.41，目标为 0.1.42。公开主分支的应用仍为 0.1.2。此目录记录受邀应用的[补丁](cast.patch)和验证方法，合并评审记录不会修改旧版应用。不包含受限媒体、房间数据或部署包。

## 行为与异常

- 佳丽按服务端 preparation.candidates 在场外加载，每批最多十位。首批十位时，换批后才请求第十一位。进度仅统计当前批次已实例化的佳丽。安姐沿用迎宾实例，单独等待和重试。自动确认仍要求安姐与本批佳丽就绪。取消、换批和刷新沿用服务端批次校验。
- 五至十位佳丽等距同向站成一排，安姐在队首与首位隔一个站距。发起人视角从问好到退步选人，两侧各保留至少三个身位，安姐在队首时另计其位置。四位以内沿用各自面向顾客的站位。旁观者仍使用自己的座位。介绍时座前茶几会挡住部分小腿，退步后可看到全身。
- 问好后可直接邀请。HTTP、WS、数据库和服务端时序不变。已有页面刷新后生效。回退可恢复上一版应用并刷新页面，无需迁移数据。

## 补丁复验

维护者可用受邀版 0.1.41 部署包在临时目录重放，使用 Node.js 22.13 或更新版本。

```sh
set -eu
review="$PWD/reviews/CAST-01-0.1.42"
tmp=$(mktemp -d)
tar -xzf "$KTV_041_ARCHIVE" -C "$tmp" ktv-demo/app
cd "$tmp/ktv-demo/app"
git apply --check "$review/cast.patch"
git apply "$review/cast.patch"
mkdir -p tests
cp "$review/cast.test.mjs" tests/
node --test tests/cast.test.mjs
```

把[双端检查](v2-cast-smoke.mjs)和[换批检查](v2-experience-smoke.mjs)放入具备依赖的隔离应用 scripts 目录，使用 Chrome 和 playwright-core，KTV_SMOKE_URL 只接受本地服务地址。用 KTV_SMOKE_COMPANION=taotao 运行换批脚本，核对请求集合和进度分母。双端脚本加 --interrupt 验证首句邀请，不加参数验证完整推荐。指定 KTV_SCREENSHOTS 目录可加测介绍期间横竖屏切换。

本机 Chrome 模拟验证通过。以肩高投影计，计入安姐后，介绍时较窄一侧在 1440 × 820 横屏约 3.38 个身位，390 × 844 竖屏约 3.62 个身位。退步后分别约 3.33 和 3.54 个身位。宽视野会缩小人物占比，双端检查同步校验留白、站距、鞋尖与桌沿、点选和推荐。手机真机与异网未测。
