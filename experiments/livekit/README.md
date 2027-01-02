# 本机语音对照实验

[第三阶段实测与决策建议](../../docs/acceptance/2026-12-17-voice-comparison.md) · [试点信令](../../docs/07-architecture/通信协议.md) · [原实施计划](../../docs/architecture/2026-12-17-vrspace-hubs-livekit.md)

仅用于合成用户和模拟音频。脚本自行启动回环服务、内存 SQLite、无头 Chrome 和可选的本机 LiveKit 子进程。正式应用由服务端固定语音拓扑，客户端没有切换入口。常规对照整实例固定拓扑。只有 switch.mjs 启用房间级切换。无需配置云服务、线上地址、API 密钥或真实用户。请勿将此实验服务代理到公网。

## 复跑

在项目根目录使用 Node 22.13 以上版本和本机 Chrome。项目依赖按[首页](../../README.md)准备。下列独立安装使用实验目录的锁文件，保留现有应用依赖。

```sh
npm ci --prefix experiments/livekit --ignore-scripts
node --test tests/voice-pilot.test.js
node experiments/livekit/benchmark.mjs mesh
```

LiveKit 组另需 [LiveKit Server 1.14.1](https://github.com/livekit/livekit/releases/tag/v1.14.1)。从可信发行渠道获取并校验对应平台制品。设置 LIVEKIT_BIN 指向可执行文件，或把 livekit-server 放入 PATH。脚本检查版本并独立启动，不能复用正在跑的服务。已测 macOS arm64。

```sh
node experiments/livekit/preflight.mjs
node experiments/livekit/benchmark.mjs livekit --app
node experiments/livekit/benchmark.mjs livekit
node experiments/livekit/benchmark.mjs livekit --red
node experiments/livekit/isolation.mjs
```

- preflight 验证正式启动检查，--app 在独立进程运行正式应用和内存库，校验同源 SDK、权限及收发。其余对照分别关闭 3D、展开所有成员列表，用 2、4、6、10 个独立浏览器上下文全开麦，最后让第 3 到 10 人关麦。两种 LiveKit 配置的差别是是否启用音频冗余编码 RED。按顺序独立运行，避免争抢资源。成功输出五行汇总 JSON，`complete` 须全部为真。指标定义见[报告](../../docs/acceptance/2026-12-17-voice-comparison.md)。
- [浏览器断言](checks.mjs)额外检查授权、订阅、收听偏好、跨页接管、WS 断开、离房和旧令牌重用。为测试刷新令牌，探针使用该 SDK 版本的内部字段，升级时须复核。握手只比较状态码。独立[隔离测试](isolation.mjs)等待 65 秒验证过期，并在新密钥的新进程中复测。
- 程序关闭后不保留房间和密钥。签发或清退失败时停止实验 SFU，禁止逐端自行切换 Mesh。回退时停止整个实验，确认临时进程退出，再运行 Mesh 组。不要将日志、开发工具网络导出或带凭据的追踪文件提交到仓库。

## 第四阶段压力测试

[数据、读数方法和切换建议](../../docs/acceptance/2026-12-17-voice-stress.md) · [入口](stress.mjs) · [统计](performance.js) · [中继和弱网](relay.mjs)

沿用上面的安装方式和 LiveKit 版本。relay 组另需 [coturn 4.19.2](https://github.com/coturn/coturn/releases/tag/4.19.2) 的 turnserver，支持 UDP 和共享密钥鉴权。使用 COTURN_BIN 指向可执行文件或加入 PATH。脚本检查版本。实测从源码临时编译，未将可执行文件加入仓库。请在隔离测试机上按顺序运行，不要同时运行其他压测。

```sh
node --test tests/voice-pilot.test.js tests/voice-stress.test.js
node experiments/livekit/stress.mjs mesh scene
node experiments/livekit/stress.mjs livekit scene
node experiments/livekit/stress.mjs mesh relay
node experiments/livekit/stress.mjs livekit relay
node experiments/livekit/stress.mjs livekit relay --red
node experiments/livekit/stress.mjs livekit load
```

- scene 使用十个 960 × 540 页面入座、展开成员、打开模拟麦克风、验证每页九路播放、场馆和十个顾客模型，采直连 30 秒。记录首个页面的 WebGL 渲染器，软件渲染结果应单列。
- relay 默认保留同一满员 3D 场景。依次运行 clean、loss、limited、recovery，每次切换后等 2 秒，再固定测 12 秒。排障可追加 `--pair` 做双人无 3D 冒烟，或 `--audio-only` 仅测十人声音。这两种结果不可替代满员 3D。若 ICE 路由不符，先检查 UDP、版本、SDK 的 rtcConfig 及 loopback 地址，禁止删断言后继续计分。
- load 关闭 3D，测 5 秒空载，再在同一 SFU 上逐步增加到 1、2、3 个独立房间，每房单独启动一个 Chrome，每次加房后等 5 秒再测 30 秒。每个房间独立检查 90 路接收。入房超时时检查匿名连接状态、音频元素数与实际播放数，保留失败记录。指标缺失、重置或人数漂移需排查，不能以零补齐。
- 标准输出为逐行 JSON，诊断信息写标准错误。必须同时看退出码和每房的 complete。弱网允许记录不完整的方向，直连、正常中继和恢复阶段要求完整。只保留脱敏汇总。测试不会修改系统网络。
- [coturn 配置示例](https://github.com/coturn/coturn/blob/master/examples/etc/turnserver.conf)中允许回环对端的选项仅限本实验。监听、转发地址和白名单限定在本机，关闭 TCP、TLS、DTLS 与管理控制台。不要将配置复制到部署环境。每次运行新建临时目录，正常结束或收到 SIGINT、SIGTERM 时停止子进程并清理。异常强杀后核实本次进程和系统临时目录下对应的 `ktv-coturn-*`，清理遗留的配置与数据库，勿打印配置内容。

## 第五阶段移动端模拟、恢复和持续通话

沿用第四阶段安装步骤。建议独占压测主机，按顺序执行，避免与其他浏览器测试竞争。使用 [第五阶段结果](../../docs/acceptance/2026-12-17-voice-endurance.md) 对照。无需真实麦克风或修改系统网络。

```sh
node --test tests/voice-endurance.test.js tests/voice-stress.test.js
node experiments/livekit/capture-probe.mjs
node experiments/livekit/stress.mjs mesh handoff
node experiments/livekit/stress.mjs livekit handoff
node experiments/livekit/stress.mjs mesh mobile
node experiments/livekit/stress.mjs livekit mobile
node experiments/livekit/stress.mjs livekit soak
```

- [采集探针](capture-probe.mjs)用浏览器拦截的空白回环页面申请 20 个模拟输入，另起 Chrome 申请 4 个。若有失败，原位重试，再释放首个输入后重试。记录成功状态和错误类别，不依赖 LiveKit、业务服务或 TURN。不同版本资源限制可能不同。
- handoff 双人全开麦、强制 UDP 中继，用 390 × 844、DPR 2、触控和粗指针模拟窄屏。首端渲染 3D。先验证 25% 单人音量，再分别中断第一端双向媒体约 3 秒、断流后替换中继源端口、关闭第一端业务 WS。[恢复检查](handoff.mjs)区分自动和手动，自动等待 35 秒后仍未恢复才尝试一次手动操作。WS 组按业务策略单独处理。输出每段的时间、阻断计数和恢复后 3 秒复验，失败保留已写出的窗口。
- mobile 十人全开麦，全部使用上述触屏参数，第一端实际加载场馆和十位顾客，其余九端只运行房间和音频。成员列表展开、收起、收起且仅首端上行限速 256 kbps 各测 20 秒。末档首端同时有双向 30–50 ms 延迟。rendered 仅统计第一端，rooms 统计全房，network 汇总代理。限速仅针对首端，其余成员不共享该预算。
- soak 默认每房独立 Chrome，在一个 SFU 上同时保持三间十人房。每 30 秒核对逐流计数，每 5 秒检查各页媒体和播放，每秒读进程指标。默认连续测 10 分钟，预热与入房另计。追加 `--minutes=30` 可延长至 30 分钟。预留足够时间和主机资源。退出码为零只说明脚本断言通过，仍须单独核对补偿、丢包、缓冲、资源峰值和最差窗口。
- 为复现第四阶段的异常，可单独执行 `node experiments/livekit/stress.mjs livekit load --shared`。此诊断故意共用一个浏览器，采集不足时预期以非零状态退出。先看 captureFailures，再查 [分层检查](diagnostics.js) 的信令、连接、发布、接收、挂载和播放，勿放宽全员开麦要求或单纯调长超时。不要把浏览器能提供的模拟设备数当成服务端容量。
- 本地模拟无法验证手机硬件、iOS Safari、真实切网和听感。待审批后的双端复验表见[发布验收](../../docs/09-testing/发布验收.md)。

## 第六阶段恢复、切换和排空

[结果与口径](../../docs/acceptance/2026-12-17-voice-transition.md) · [信令](../../docs/07-architecture/通信协议.md) · [试点控制器](switchboard.js)

沿用上述依赖，切网模拟需要 COTURN_BIN，LiveKit 组需要 LIVEKIT_BIN。独立运行以下命令。建议手动顺序重复双人和四人场次至少三次，保留失败结果。

```sh
node --test tests/mesh-ice.test.js tests/mvp-realtime.test.js tests/voice-switch.test.js
node experiments/livekit/stress.mjs mesh handoff
node experiments/livekit/stress.mjs mesh handoff --group
node experiments/livekit/stress.mjs livekit handoff
node experiments/livekit/switch.mjs
node experiments/livekit/stress.mjs livekit soak --minutes=30 --drain
```

- handoff 额外输出每页相对毫秒和状态名，最多 128 条。pause、rebind 的时间轴从阻断前开始，automaticMs 从再次放通起算。ws 的 socketMs 从关闭业务 WS 起算，mediaMs 单独量媒体恢复。四人组检查首次断流与变更端口时的原连接和重启次数，最后关闭 WS 时允许重建。
- [切换脚本](switch.mjs)启动十人实验房和双人对照房。只经本机进程发起，分别做正常切换、正常清退、再次切换、强制结束本轮创建的 SFU 子进程。检查旧令牌握手被拒，保持控制房，核对全部页面停旧、音量、席位与业务 WS。barrierMs 含控制操作和全部页面停旧确认，joinMs 含脚本并行点击与播放就绪检查，随后单独取 2 秒媒体窗口。真人重新操作耗时未计。
- [整房客户端](switch-voice.js)只由实验服务挂载。停止确认或撤权失败时保持暂停，确认专用 SFU 进程退出后才可统一降级。若超时，保留失败状态、清理本机实例，禁止对部分页面单独强制切换或复用凭据。
- soak 的 --drain 在加房前增加 5 秒空载基线。计时结束后关闭压测浏览器，等待 SFU 报告零成员、零房间（最多 90 秒），复核管理接口，再观察 30 秒。耗时还包括加房与排空。关闭浏览器模拟批量断开，不能代替逐个正常离房。应使用独立主机复验性能，并检查所有窗口和退出码。

## 依赖与分发

coturn 使用 [BSD-3-Clause](https://github.com/coturn/coturn/blob/4.19.2/LICENSE)，仅作为本机外部测试工具。

[锁文件](package-lock.json)记录精确依赖、来源、完整性和许可。LiveKit Server、[浏览器 SDK 2.26.3](https://github.com/livekit/client-sdk-js)、[服务端 SDK 2.20.2](https://github.com/livekit/node-sdks) 和 [Playwright Core 1.66.0](https://github.com/microsoft/playwright) 采用 Apache-2.0。服务器的 [NOTICE](https://github.com/livekit/livekit/blob/v1.14.1/NOTICE) 和 [LICENSE](https://github.com/livekit/livekit/blob/v1.14.1/LICENSE) 随上游制品提供。实验从安装目录读取客户端 UMD，并由[本机入口](site.mjs)核验 SHA-256。仓库不复制 SDK、二进制或密钥，正式静态清单不分发试点代码。若将来对外分发，须复核完整依赖的许可、版权声明和通知。
