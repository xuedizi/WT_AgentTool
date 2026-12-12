# 贝贝

[21 秒包厢预览](Beibei.mp4)使用项目的 Babylon.js 场景、角色和动作，以专门的近景机位渲染。预览使用贝贝的介绍语音和《月色摇摆》配乐。实际轮舞继续按房间规则从现有曲库随机选曲。

- [四人选角](selection.png) · [介绍](intro.png) · [手机竖屏](mobile.png)
- [入座](sofa.png) · [摇盅](dice.png) · [舞台](dance.png)
- [运行时模型](../../assets/characters/beibei.glb) · [原始模型说明](../Lin/README.md)

## 在原工作区复现

在仓库根目录执行。需要本地 Node、FFmpeg、Chrome 和长乐未央工程的 Three.js 与 Playwright Core 依赖。运行项目本身只使用打包后的资源。

```sh
npm ci --prefix work/beibei
node work/beibei/build.mjs
npm run audit:characters
npm run verify:assets
npm test
npm run build
```

语音已在 assets/voices/iris 内。voices.py 使用本机已有的 MLX 环境和项目配音样本补充缺失的语音。

在独立终端启动临时服务进行验收。该服务重启后清空测试房间。

```sh
HOST=127.0.0.1 PORT=4269 KTV_DATABASE=:memory: node scripts/serve.mjs
```

另开终端运行体验测试或渲染预览。

```sh
export PLAYWRIGHT_CORE="$PWD/changle-weiyang/源码/node_modules/playwright-core"
export KTV_SMOKE_URL=http://127.0.0.1:4269/
KTV_SMOKE_COMPANION=beibei node scripts/v2-experience-smoke.mjs
bash work/beibei/reel.sh
```
