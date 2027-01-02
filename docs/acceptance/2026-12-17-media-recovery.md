# 2026-12-17 · 声音自检、播放恢复与角色重试

[文档索引](../README.md) · 主题 32、36、41、42 · 工作区 0.1.3 未发布改动 · 本地验证通过，实体机待测 · 建议复核为前端、音频、测试

对应[第一阶段计划](../architecture/2026-12-17-vrspace-hubs-livekit.md)的基线、声音和单角色恢复。保留 WebRTC Mesh、原有房间协议、数据库和旧会话替换规则。未引入 SFU 或新增成员数据采集。

## 环境和观察

macOS 27.2.1 arm64，Node.js 23.9.0，Chrome 159.0.8154.59 无头模式，Playwright Core 1.66.0 安装在项目外。仅回环服务与内存 SQLite，使用合成测试身份。与 CI 的 Ubuntu / Node 22 不同。

| 用例 | 改动前 | 复验结果 |
|---|---|---|
| T07 播放受阻 | play 拒绝后，连接状态可能覆盖提示，恢复失败无反馈 | 浏览器注入播放拒绝。再次失败和连接更新后，独立警告仍在。放开拦截并点击恢复后，音频元素开始播放、提示消失。Node 另测部分成功、旧请求、换轨和离场 |
| T07 本机自检 | 没有独立测试入口 | 扬声器测试未启动采集。模拟麦克风有电平，测试结束或关闭设置后轨道 ended，测试期间无对端连接。Node 覆盖拒权、超时、迟到授权、设备中断与复用通话音轨 |
| T07 双会话 | 复核原有连接和信令行为 | 独立 Chrome 上下文使用模拟媒体，拒麦仍能收包。静音、模拟 ICE 失败、WS 重连、双向 RTP、直连指标和退出清理通过 |
| T08 单模型 | 相同资源失败后继续读取同一失败结果 | 在 Chrome 阻断安姐 GLB，确认替身显示。恢复网络后连点重试，正式模型出现，替身关闭，仍为同一个 Babylon 场景。Node 另测共享实例和重试期间离场 |
| T08 场景回归 | 保持原有整场恢复 | 1024 桌面宽度及 320、390 触摸模拟下的点击、拖动、机位检查通过。另测引擎阻断、上下文丢失、重入和清理 |

## T10 单机语音阶梯

一次独立阶梯运行，关闭 Babylon 引擎加载，所有会话开模拟麦克风。每档在最多 30 秒的轮询期内，比较同一批连接间隔约 1 秒的入站音频 RTP 包计数，要求同一轮所有端均有 n−1 个方向增长。表内分子为增长的接收方向数，分母为 n × (n−1)。

| 独立会话数 | 每端增长的接收方向数 | 全房观察 |
|---:|---:|---:|
| 2 | 1 | 2 / 2 |
| 4 | 3 | 12 / 12 |
| 6 | 5 | 30 / 30 |
| 10 | 9 | 90 / 90 |

这组观察只能说明单机短时收包。没有验证可懂度、音量、持续稳定性、移动网络或多人同时渲染 3D 时的性能，不能据此批准 D5 或扩量。

## 复跑

项目根目录下运行。先看 [语音](../../tests/voice-playback.test.js)、[自检](../../tests/sound-check.test.js)、[加载](../../tests/scene-assets.test.js)和[渲染](../../tests/babylon-models.test.js)用例。现场结果为 26 个针对性测试通过，Node 全量 167 通过、0 失败、0 跳过，Python 美术测试 9 通过。语法、角色审计、发布清单模型导入与环境验证均通过。未执行发布构建、升版、部署或线上数据操作。

```sh
node --test tests/voice-playback.test.js tests/v2-voice-recovery.test.js tests/sound-check.test.js tests/scene-assets.test.js tests/babylon-models.test.js tests/scene-host.test.js
npm test
npm run test:art
npm run audit:characters
npm run verify:assets
npm run verify:environment
npm run check
```

浏览器复验使用已安装的 Chrome，将 PLAYWRIGHT_CORE 指向 playwright-core 包目录。清空外部服务地址和 TURN / STUN 配置后执行[语音脚本](../../scripts/v2-voice-smoke.mjs)，它会自行启停内存服务。阶梯模式仅支持脚本自建的本地服务。

```sh
unset KTV_SMOKE_URL TURN_URLS TURN_SECRET TURN_FORCE_RELAY STUN_URLS PUBLIC_ORIGIN
node scripts/v2-voice-smoke.mjs
KTV_VOICE_LADDER=1 node scripts/v2-voice-smoke.mjs
```

[场景脚本](../../scripts/v2-camera-smoke.mjs) 使用独立回环实例。一个终端执行以下命令，另一终端设置同样的 PLAYWRIGHT_CORE 后执行 `KTV_SMOKE_URL=http://127.0.0.1:4173/ node scripts/v2-camera-smoke.mjs`。完成后停止该实例。

```sh
HOST=127.0.0.1 PORT=4173 KTV_DATABASE=:memory: node scripts/serve.mjs
```

**未测项**包括 iOS Safari、Android Chrome、内置浏览器、蓝牙真设备、异网实体机互读短码、强制 TURN、真实切网、满员实景帧率与温升、多房压测。复核按[放行单](../09-testing/发布验收.md)记录，未给出生产通过结论。
