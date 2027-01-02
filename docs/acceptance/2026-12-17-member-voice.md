# 2026-12-17 · 发言提示、成员音量与单独静音

[文档索引](../README.md) · 工作区 0.1.3 未发布改动 · SOCIAL-01 / T07、T10 · 本机自动化验证，真机待测

本轮落实[源码调研中的改进 C](../architecture/2026-12-17-vrspace-hubs-livekit.md)。在「包厢成员」查看远端真人声音活动，也可从「声音设置」点「成员音量与发言提示」。[收听规则](../07-architecture/实时媒体.md)只影响当前页。继续使用 WebRTC Mesh，未新增第三方依赖、房间命令、数据库字段或媒体服务。

## 本地验证

macOS 27.2.1 arm64、Node.js 23.9.0、Chrome 159.0.8154.59 无头模式、Playwright Core 1.66.0。Chrome 独立上下文使用模拟麦克风，通过回环服务和内存 SQLite 连接。测试包含真实 WebRTC 收包和模拟故障。系统与 CI 的 Ubuntu / Node 22 不同。

| 场景 | 观察 |
|---|---|
| T07 发言提示 | 拦截播放时无提示，恢复播放后点亮。收起 320 像素宽的手机抽屉后清除，重新展开恢复。模拟切后台时提示清除，音频元素保持播放，返回前台或对端重新开麦后恢复提示。Node 覆盖多路同时发言、低电平、停包、统计缺失和过期回调 |
| T07 收听隔离 | A 的总音量 60%，B 为 25%，C 为 50%。A 的音频元素分别读回 0.15 和 0.30。静音 C 后 B 仍有提示。另单独静音 B 时，B 的发送轨仍启用。恢复保留原比例。语音指标请求未增加发言、音量或静音字段 |
| T07 连接与席位 | 模拟 ICE 故障与断开 WS 后重连，成员音量和静音保留。第三人进房时原滑块和焦点保持。第三人退房后，同名新成员坐回原位，默认音量 100% 且未静音 |
| T07 浏览器限制 | Chrome 模拟忽略网页音量写入，连接前设为 0% 的成员可在收到提示后调回 100%，恢复播放和发言提示。Node 覆盖音量赋值抛错 |
| T08 界面回归 | 1024 像素桌面和 320、390 像素触摸模拟检查通过。声音抽屉与骰局弹窗保持原机位。另测引擎下载时退房、重新进入、上下文恢复、替身和单角色模型重试 |

T10 阶梯测试关闭 Babylon 加载，各端展开成员列表并开模拟麦克风。每档在 30 秒内轮询，以同一轮间隔约 1 秒的入站音频 RTP 计数增长为准。

| 会话数 | 每端增长的接收方向数 | 全房增长方向数 / 预期 |
|---:|---:|---:|
| 2 | 1 | 2 / 2 |
| 4 | 3 | 12 / 12 |
| 6 | 5 | 30 / 30 |
| 10 | 9 | 90 / 90 |

## 复跑

[成员语音测试](../../tests/member-voice.test.js)等针对性用例 19 项通过，Node 全量 173 项通过，0 失败、0 跳过。Python 美术测试 9 项通过，角色审计、素材导入、环境验证、JavaScript 语法检查通过。

```sh
node --test tests/member-voice.test.js tests/voice-playback.test.js tests/v2-voice-recovery.test.js tests/site.test.js
npm test
npm run test:art
npm run audit:characters
npm run verify:assets
npm run verify:environment
npm run check
```

安装 Chrome 并将 PLAYWRIGHT_CORE 指向本地 playwright-core 包目录。[语音脚本](../../scripts/v2-voice-smoke.mjs)自行启停回环实例，默认跑三人收听隔离，阶梯模式单独执行。[场景回归](../../scripts/v2-camera-smoke.mjs)沿用[第一阶段复跑步骤](2026-12-17-media-recovery.md)。

```sh
unset KTV_SMOKE_URL KTV_VOICE_LADDER TURN_URLS TURN_SECRET TURN_FORCE_RELAY STUN_URLS PUBLIC_ORIGIN
node scripts/v2-voice-smoke.mjs
KTV_VOICE_LADDER=1 node scripts/v2-voice-smoke.mjs
```

## 验收边界

发言提示依赖远端声音能量，环境噪声可能触发。元素音量读数和短时收包只能验证程序行为。真人辨听、噪声误报率、实体 iOS 和 Android、内置浏览器、蓝牙、异网与强制 TURN、满员实景帧率和低端机温升未验证。须按[发布验收](../09-testing/发布验收.md)补测。本轮未打包、升版、部署或操作线上数据。
