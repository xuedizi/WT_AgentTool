# 32 / 33 / 36 · VRSpace、Hubs 与 LiveKit 源码选型和实施计划

[文档索引](../README.md) · 2026-12-17 · 工作区 0.1.3（HEAD `05a382a`）· 技术调研与待评审提案 · 建议牵头为前端、实时媒体、测试

适用 [ROOM-01、SOCIAL-01、GAME-01](../02-product/产品总体需求.md)、[CAST-01、SHOW-01](../02-product/邀约与演出.md) 和 [T07、T08](../09-testing/发布验收.md)。现行行为以[总体架构](../07-architecture/总体架构.md)、[通信协议](../07-architecture/通信协议.md)、[实时媒体](../07-architecture/实时媒体.md)为准。下文的接口、权限、工期和验收数值均为建议，没有启用新功能或改变开放范围。

> 后续进展 · 2026-12-17 已实现第一阶段的声音自检、播放恢复与单角色重试。下文的工作区观察、行号与最小复验针对改动前的基线。当前行为、测试命令与限制见[第一阶段本地报告](../acceptance/2026-12-17-media-recovery.md)。

> 第二阶段进展 · 2026-12-17 已在工作区实现改进 C 的成员列表发言提示、音量和静音，见[第二阶段本地报告](../acceptance/2026-12-17-member-voice.md)。仍使用 Mesh，未改变 3D 座位或媒体可见范围。

> 第三阶段进展 · 2026-12-17 已拆分 Mesh 传输并完成 LiveKit 本机合成音频对照。当前范围和限制见[第三阶段报告](../acceptance/2026-12-17-voice-comparison.md)及[试点信令](../07-architecture/通信协议.md)。原提案保留作历史参考。

> 第四阶段进展 · 2026-12-17 已完成本机满员 3D、中继弱网和多房间负载验证。[压力测试与切换建议](../acceptance/2026-12-17-voice-stress.md)保留 Mesh 默认值，异网真机与上线评审待完成。

> 第五阶段进展 · 2026-12-17 完成本机[多房超时定位、触屏与网络切换模拟和持续通话测试](../acceptance/2026-12-17-voice-endurance.md)。异网真机保留待测。

> 第六阶段进展 · 2026-12-17 见 [ICE 恢复、整房切换与长时并发](../acceptance/2026-12-17-voice-transition.md)。常规服务仍为 Mesh，整房切换仅供本机隔离演练。

## 先做什么

**先让用户能判断自己是否听得到，再解决单个角色加载失败。** 两项都能在现有架构内交付。保存同一组真机的 Mesh 基线后，再决定是否投入 LiveKit。即使明天换成 SFU，浏览器仍可能拒绝播放，模型失败也不会自行恢复。

| 来源 | 可直接用的部分 | 建议自己实现的部分 | 不引入的部分 |
|---|---|---|---|
| VRSpace | 单文件 AssetLoader 可以在隔离实验中运行，共享容器能力本项目已有 | 失败资源独立重试、实例和容器分别释放、导入时提示动作缺失 | 整套 npm 包、WorldManager、外部角色服务 |
| Hubs | 音量计算纯函数可以独立执行，量程不适合直接接入 | 已入房用户的声音自检、受阻恢复、成员音量与说话提示 | React / A-Frame 组件、访客旁听、按显示名长期储存偏好 |
| LiveKit | 试点可直接用 Go 服务、浏览器 SDK 和 Node SDK | 本项目的成员授权、会话替换、离房撤销、指标和回退 | 用媒体房间接管席位、骰局、演出或私有快照 |

### 源码基线

源码链接固定到本次读取的提交，便于复查。包版本由 npm 元数据另查。以下许可证仅指相应代码仓库，第三方依赖、模型、配音、歌曲、品牌需独立核对。

| 项目 | 版本与许可文件 | 复核重点 |
|---|---|---|
| VRSpace | [b45d699 · Apache-2.0](https://github.com/jalmasi/vrspace/blob/b45d699774b02fe2a8e90460fc53eb090fcfcb8a/LICENSE) | [源码包 0.8.8](https://github.com/jalmasi/vrspace/blob/b45d699774b02fe2a8e90460fc53eb090fcfcb8a/babylon/package.json#L1-L40)，本次查到的 npm 包为 0.8.7，两者均声明 Babylon 7 系依赖 |
| Hubs Foundation | [986d07a · MPL-2.0](https://github.com/Hubs-Foundation/hubs/blob/986d07a758e9d1184cb355385c6460391bd238d0/LICENSE) | 审阅 Web 客户端。采用交互思路，若分发其源文件或修改版，先核对许可、声明与对应源码提供方式 |
| LiveKit Server | [8a74bad · Apache-2.0](https://github.com/livekit/livekit/blob/8a74bad9688b94282ffb8f511a1f6645738886d1/LICENSE) | v1.14.1，审阅 Go 会话管理、权限与上游测试 |
| livekit-client | [2182f09 · Apache-2.0](https://github.com/livekit/client-sdk-js/blob/2182f094c866a044d1730f55a17aa3b2e8163f8f/LICENSE) | [2.26.3 浏览器入口](https://github.com/livekit/client-sdk-js/blob/2182f094c866a044d1730f55a17aa3b2e8163f8f/package.json#L1-L16)，实测同版 npm 包 |
| livekit-server-sdk | [424d20f · Apache-2.0](https://github.com/livekit/node-sdks/blob/424d20ff9ffa1f4e93009635a05a915ae0859d9d/LICENSE) | [2.20.2 Node 入口](https://github.com/livekit/node-sdks/blob/424d20ff9ffa1f4e93009635a05a915ae0859d9d/packages/livekit-server-sdk/package.json#L1-L15)，实测同版 npm 包 |

## 一、VRSpace 与本项目的角色加载

### 为什么保留 SceneAssets

上游 [AssetSync](https://github.com/jalmasi/vrspace/blob/b45d699774b02fe2a8e90460fc53eb090fcfcb8a/babylon/js/core/asset-loader.js#L9-L26) 按 URL 复用加载中的 Promise。第一个调用者收到容器，后续调用者得到 [instantiateModelsToScene 的结果](https://github.com/jalmasi/vrspace/blob/b45d699774b02fe2a8e90460fc53eb090fcfcb8a/babylon/js/core/asset-loader.js#L81-L119)。[unloadAsset](https://github.com/jalmasi/vrspace/blob/b45d699774b02fe2a8e90460fc53eb090fcfcb8a/babylon/js/core/asset-loader.js#L222-L244) 分别处理主实例和副本，最后一个引用退出才释放容器。

本地用仓库的 Babylon.js 8.0.0、glTF 加载器和 NullEngine，加一个内存三角形，直接执行上游未修改的 `asset-loader.js`。同 URL 两次并发加载共享一个容器，首个回调无实例集合，第二个有一个根节点。先释放副本再释放主对象，剩余容器与场景网格均为 0。这个结果只覆盖最小几何，没覆盖 GPU、骨骼和表情。**单文件兼容有证据，整包兼容没有。**

现有 [SceneAssets](../../src/scene-assets.js#L28-L49) 已合并同 key 请求，离场后丢弃迟到结果。[BabylonRenderer](../../src/babylon-renderer.js#L78-L110) 对每个人生成独立实例，清理实例后再 retain 仍在场的资产。人物与长乐未央场馆的加载方式不同。直接替换会引入首个使用者的特殊分支，还要重验共享材质、克隆表情管理器、阴影与合影。当前清单中的五个角色 URL 各不相同，无证据表明改用 URL 做键能减少下载。

### 改进 A · 单角色恢复，不重启包厢

**已复现**，让加载器第一次抛错、第二次可成功。同一 key 连续两次 get 返回 null，实际只调用一次加载器。清退该 key 后再取才成功。失败 Promise 在 pending 内保留，同时渲染器已设置 `item.requested`。[场景宿主](../../v2/scene.js) 的整场失败重试无法覆盖仍在正常渲染的单角色替身。

建议沿调用链处理，保留替身并继续骰局和节目。

1. 在 SceneAssets 增加失败状态和仅对失败项生效的重试入口。显式点击才发起新加载，同一 key 并发重试合并，待定和成功项不可误删。先登记请求再调用加载器，覆盖同步抛错。避免每帧自动重试。
2. 在 renderer 增加 `retryCharacter(assetKey)`，对匹配且仍可见的替身重新调度 replaceAvatar。加载失败重取容器，实例化失败仅清理本次残留并复用健康容器。提交结果前同时核对场景、item 引用和尝试序号，清退的旧任务不能删除新容器。
3. [适配器](../../v2/babylon-adapter.js) 向场景宿主传递可恢复错误类型和角色键。只显示“角色暂用替身 · 重新加载”，不从错误文案反推业务键。成功后直接追到当前节目阶段，禁止重发预约或音频就绪。场馆和 WebGL 上下文丢失沿用原流程。
4. 扩展 [scene-assets](../../tests/scene-assets.test.js)、[babylon-models](../../tests/babylon-models.test.js)、[scene-host](../../tests/scene-host.test.js)。断言首次失败、双击只新增一次加载、退房后再成功无残留、同资源另一实例保持可见、反复换批后容器数回到基线。

### 角色动作的复用边界

[AvatarAnimation](https://github.com/jalmasi/vrspace/blob/b45d699774b02fe2a8e90460fc53eb090fcfcb8a/babylon/js/avatar/avatar-animation.js#L46-L85) 依据动作名推测 idle / walk 等用途。可在素材导入工具中列出缺失项和候选，仅供美术确认。运行时仍按 [scene.json](../../assets/scene.json) 与 [角色动作测试](../../tests/authored-animation.test.js) 指定动作，不能因名称相似自动替换舞蹈。

[BotController](https://github.com/jalmasi/vrspace/blob/b45d699774b02fe2a8e90460fc53eb090fcfcb8a/babylon/js/avatar/bot-controller.js#L14-L42) 监听人物事件并驱动动画和语音合成，[WorldManager](https://github.com/jalmasi/vrspace/blob/b45d699774b02fe2a8e90460fc53eb090fcfcb8a/babylon/js/core/world-manager.js#L73-L96) 依赖全局场景与网络监听。只借鉴事件分发。后续用现有 [scene-frame](../../v2/scene-frame.js) 和 [show-phase](../../v2/show-phase.js) 判断动作，以节目、角色、阶段为键防止重复启动。掉线回房直接定位当前阶段，沿用已核准配音，不接入外部语音或聊天服务。

## 二、Hubs 与包厢声音体验

### 从用户听不到声音的路径入手

[RoomEntryModal](https://github.com/Hubs-Foundation/hubs/blob/986d07a758e9d1184cb355385c6460391bd238d0/src/react-components/room/RoomEntryModal.js#L41-L66) 分开入场和旁观。[MicSetupModalContainer](https://github.com/Hubs-Foundation/hubs/blob/986d07a758e9d1184cb355385c6460391bd238d0/src/react-components/room/MicSetupModalContainer.js#L16-L50) 将麦克风许可、设备、试音、音量条和入场静音分别处理。[设备管理](https://github.com/Hubs-Foundation/hubs/blob/986d07a758e9d1184cb355385c6460391bd238d0/src/utils/media-devices-manager.js#L19-L58) 监听设备变化并按能力开放选择。它们依赖 React、APP 和场景上下文。我们的入口放在**已确认成员的声音设置**，允许跳过，不增加入场阻塞，不给邀请链接预览者任何房间数据。

**已复现**，用拒绝 play 的模拟音频元素触发 [VoiceSession.ontrack](../../src/voice.js#L7-L17)，随后调用 report 更新连接数。提示由“浏览器阻止声音播放”变为“已连接 1 位客人”，再次 resume 失败无新提示。[语音控制器](../../v2/voice.js#L165-L202) 按连接状态上报 connected，不能据此计算互听率。

### 改进 B · 分开显示四种状态

| 用户看到什么 | 状态来源 | 恢复行为 |
|---|---|---|
| 未加入 / 连接中 / 已连接 N 人 | 当前语音会话和连接状态 | 网络重试只处理连接问题，不能清除播放错误 |
| 未开麦 / 等待授权 / 开麦 / 拒绝 | 用户意愿、许可结果及有效轨道 | 只听不调 getUserMedia，拒绝仍能游戏。麦克风拔出或轨道 ended 后恢复开麦入口 |
| 等待他人发言 / 播放受阻 / 可播放 | 当前成员各自的媒体元素及播放结果 | 点击恢复时在手势内启动播放，分别收集结果。仅清除成功音轨的错误，最后一条失败消失才撤下提示 |
| 本机扬声器测试 / 麦克风电平 | 用户主动触发的短测试音、已获准的本地音轨 | 试音不入房间音轨、不录音。双向互听仍需双方读码确认 |

在 [v2/voice.js](../../v2/voice.js) 由一处函数渲染以上状态。对端替换、离场和迟到的播放 Promise 必须核对当前会话与音轨。加入部分失败、连续两次恢复失败、旧会话失败晚到、关麦期间授权返回等用例。保留现有真人、背景、演出、配音独立音量。

### 改进 C · 谁在说话，单独调低谁

- [Hubs 音量反馈](https://github.com/Hubs-Foundation/hubs/blob/986d07a758e9d1184cb355385c6460391bd238d0/src/components/audio-feedback.js#L7-L77) 使用均方根、平滑和静音休眠。建议先在成员列表提示，Mesh 端只在本地对已播放的真人轨道做低频采样，静音轨轮询、活动轨加快，后台暂停。分析节点不接第二路输出。SFU 可消费 ActiveSpeakersChanged。麦克风电平或发言记录不写房间快照、日志、数据库。
- [音量函数](https://github.com/Hubs-Foundation/hubs/blob/986d07a758e9d1184cb355385c6460391bd238d0/src/utils/avatar-volume-utils.js#L1-L48) 可独立执行。实测第 11 和 20 档增益约为 1.33 和 7.33，不能原样赋给现有 0 到 1 的音量控件。首版采用真人总音量 × 成员系数，两者均限制在 0 到 1。仅在本页按 memberId 保存，离房清理，避免同名误伤。
- 先确认 [成员标识映射](../../v2/scene-frame.js#L96-L109)，再决定是否在座位加提示。不要给虚拟角色标真人发言。暂缓 [空间衰减](https://github.com/Hubs-Foundation/hubs/blob/986d07a758e9d1184cb355385c6460391bd238d0/src/systems/audio-gain-system.js#L19-L69)，镜头转向舞台不应让同桌好友突然听不清。按 [D2](../01-strategy/路线图.md) 先评审新增音频处理和可见范围。

## 三、LiveKit 试点设计

### 能直接接入的三块

| 组件 | 上游源码与本次验证 | 本地落点 |
|---|---|---|
| livekit-client | [Room](https://github.com/livekit/client-sdk-js/blob/2182f094c866a044d1730f55a17aa3b2e8163f8f/src/room/Room.ts#L1-L24) 继承 CoreRoom，[轨道订阅事件](https://github.com/livekit/client-sdk-js/blob/2182f094c866a044d1730f55a17aa3b2e8163f8f/src/room/CoreRoom.ts#L2608-L2628)、[音频输出](https://github.com/livekit/client-sdk-js/blob/2182f094c866a044d1730f55a17aa3b2e8163f8f/src/room/track/RemoteAudioTrack.ts#L49-L65)、[恢复播放](https://github.com/livekit/client-sdk-js/blob/2182f094c866a044d1730f55a17aa3b2e8163f8f/src/room/CoreRoom.ts#L1413-L1451) 可直接用 | 新增 v2/livekit-voice.js。SDK 的 UMD 文件在 Node VM 中导出 LivekitClient.Room。实测 655,696 字节，Node gzip 后 168,106 字节。仅试点成员点击语音时同源懒加载 |
| livekit-server-sdk | [AccessToken](https://github.com/livekit/node-sdks/blob/424d20ff9ffa1f4e93009635a05a915ae0859d9d/packages/livekit-server-sdk/src/AccessToken.ts#L197-L216)、[VideoGrant](https://github.com/livekit/node-sdks/blob/424d20ff9ffa1f4e93009635a05a915ae0859d9d/packages/livekit-server-sdk/src/grants.ts#L40-L80)、[RoomServiceClient](https://github.com/livekit/node-sdks/blob/424d20ff9ffa1f4e93009635a05a915ae0859d9d/packages/livekit-server-sdk/src/RoomServiceClient.ts#L231-L252) | 新增 server/media-session.js。只在服务端签发、撤销与核对成员。两个权限组合均已离线签发和验签，尚未在 SFU 检验执行结果 |
| LiveKit Server | [RoomManager](https://github.com/livekit/livekit/blob/8a74bad9688b94282ffb8f511a1f6645738886d1/pkg/service/roommanager.go#L352-L423) 区分恢复旧连接与同身份新加入，后者会移除旧连接 | 独立媒体进程。只转发真人语音。Go 服务不读业务库，不参与骰局裁决、角色归属或节目排期 |

**边界**。保留 [lounge](../../v2/lounge.js) 现有 mountVoice 外观和 [room-client](../../src/room-client.js) 的 onConnection、onSignal、update、dispose 关系。先把 [voice.js](../../v2/voice.js) 中 ICE、SDP、对端表、重试定时器抽到 Mesh 实现，再加 SFU。不要只替换 [VoiceSession](../../src/voice.js)，上层目前还直接访问 peers、sender 和 PC。

| 统一操作 | Mesh 实现 | LiveKit 实现 |
|---|---|---|
| 只听加入 | 维持 ICE + voice.join + 对端协商 | 先注册事件，再 Room.connect。只订阅已确认成员的麦克风，未收到映射先不播放 |
| 用户开麦 / 关麦 | getUserMedia / stop + replaceTrack(null) | 确认发布权限后启用麦克风。关麦先停止本地采集并取消发布，校验设备释放。仅 [禁用麦克风](https://github.com/livekit/client-sdk-js/blob/2182f094c866a044d1730f55a17aa3b2e8163f8f/src/room/participant/LocalParticipant.ts#L632-L653) 可能只触发 [mute](https://github.com/livekit/client-sdk-js/blob/2182f094c866a044d1730f55a17aa3b2e8163f8f/src/room/track/LocalAudioTrack.ts#L55-L72) |
| 有人进入、退出 | PC.ontrack / closePeer | TrackSubscribed 时按媒体身份和轨道 SID 去重、attach 并设置音量。TrackUnsubscribed 或离场时 detach 并移除元素。旧事件不能移除替代轨 |
| 恢复、重连 | 受阻提示和有界 ICE 恢复 | 用户手势调用 startAudio，监听 AudioPlaybackStatusChanged。由 [SDK 管理重连](https://github.com/livekit/client-sdk-js/blob/2182f094c866a044d1730f55a17aa3b2e8163f8f/src/room/CoreRoom.ts#L563-L613)，不并行运行 Mesh 重试。恢复后重新核对映射和存量轨 |
| 离房 | 取消计时器、释放设备、关闭 PC | 先标记本地会话失效、停轨移除输出，再解除订阅并 [disconnect](https://github.com/livekit/client-sdk-js/blob/2182f094c866a044d1730f55a17aa3b2e8163f8f/src/room/CoreRoom.ts#L1132-L1165)。业务 WS 和媒体事件到达顺序任意 |

### 控制流程草案，尚未修改协议

1. 首轮用独立测试环境按房间固定拓扑，默认 Mesh。保留 GET ice 和现有 voice.* 语义。试点页面经受控配置获知模式，向原 WS 发送新类型 `voice.sfu.join`，含 requestId、session、意愿 listen 或 mic。旧客户端在 SFU 房请求 Mesh 时明确提示刷新并拒绝语音，仍可玩游戏。严禁同房两个拓扑各自成组。
2. [realtime](../../server/realtime.js#L95-L120) 延用有效会话和同房成员检查。按 roomId + memberId 串行处理，同一连接及 requestId 的重复加入合并，过期请求不能重新取得控制权。仅用户主动操作可替换现有页面。加入与恢复分开，恢复必须匹配当前代次。签发前和异步返回时复核成员关系及会话，过期结果丢弃并清退。
3. 服务端生成不含个人信息的媒体房间名与**每代唯一**媒体身份。仅本连接收到 `voice.sfu.ready` 的 wsUrl、token、session 和代次。令牌只放内存，不写日志、持久回执、共享快照或邀请链接。给同房已加入语音者单独同步媒体身份与 memberId 的映射，替换时撤除旧映射。该新增可见范围需负责人确认。
4. 只听令牌限定单房，roomJoin、canSubscribe 为真，canPublish、canPublishData 为假。开麦版本仅允许 MICROPHONE，均无管理权限。首轮用新的授权代次切换听说模式，先停旧轨并撤旧权，再发下一代。拒麦或申请失败保持或恢复只听。若切换延迟影响体验，再测 [updateParticipant](https://github.com/livekit/node-sdks/blob/424d20ff9ffa1f4e93009635a05a915ae0859d9d/packages/livekit-server-sdk/src/RoomServiceClient.ts#L328-L359) 的完整权限替换和旧令牌处理。
5. WS 断线时停止本端媒体，服务端清退该代媒体连接，席位仍按现有宽限规则处理。新页面接管后旧页面收到 voice.replaced，停止采集和自动重连。离席、换房成功、超期、服务重启都要对账。挂接 [失效通知](../../scripts/serve.mjs#L14-L21)，补上异常断开兜底。撤销失败可重试，未确认隔离前暂停该房媒体。进程重启须能找回待清退身份或隔离旧媒体房，不能依赖已丢失的内存表。

### 最容易遗漏的验收项是旧凭据能否恢复收听

[自建版对照表](https://docs.livekit.io/transport/self-hosting/) 与这一提交的实现细节存在差异。以目标构建和实测为准。

- [配置](https://github.com/livekit/livekit/blob/8a74bad9688b94282ffb8f511a1f6645738886d1/pkg/config/config.go#L599-L606) 中 token_revocation.enabled 默认关闭。[依赖注入](https://github.com/livekit/livekit/blob/8a74bad9688b94282ffb8f511a1f6645738886d1/pkg/service/wire_gen.go#L303-L322) 根据配置及存储类型选择撤销服务。需验证部署版本、实际配置与存储重启后的效果。
- [会话启动和定期刷新](https://github.com/livekit/livekit/blob/8a74bad9688b94282ffb8f511a1f6645738886d1/pkg/service/roommanager.go#L798-L811) 会给客户端新令牌。[刷新实现](https://github.com/livekit/livekit/blob/8a74bad9688b94282ffb8f511a1f6645738886d1/pkg/service/roommanager.go#L1196-L1224) 取默认有效期与剩余有效期中的较大值，[默认是 10 分钟](https://github.com/livekit/livekit/blob/8a74bad9688b94282ffb8f511a1f6645738886d1/pkg/service/roommanager.go#L63-L66)。应用初始令牌即使只签 60 秒，也不能推算 60 秒后强制下线。
- [移除实现](https://github.com/livekit/livekit/blob/8a74bad9688b94282ffb8f511a1f6645738886d1/pkg/service/roomservice.go#L265-L285) 和 [上游测试](https://github.com/livekit/livekit/blob/8a74bad9688b94282ffb8f511a1f6645738886d1/test/tokenrevocation_test.go#L60-L109) 表明，开启撤销后的普通移除仍有时间宽限。对已作废的独立媒体身份，在隔离环境验证显式 revokeTokenTs 的秒级边界、时钟偏差、尚未入场和已离线状态。新会话不复用旧媒体身份，避免迟到的移除操作误伤新连接。
- 放行前用合成音和测试身份覆盖替换、退出、过期、重启。确认旧连接无后续媒体，旧初始令牌和刷新令牌均不能重新收听或发言，新代可正常加入。任一失败则暂停试点并恢复整房 Mesh。以上上游测试仅阅读，尚未在本地运行。

### 成本和兼容

- 十人全开麦时 Mesh 最多 45 对，每端最多发往 9 个对端。SFU 每个发布者通常只上传一份，每端仍可能接收 9 路。若 n 人中 k 人发言、全订阅、单流有效速率 b，则转发出口量级为 k × (n−1) × b。十人全发言是 90b。实测须包含协议开销、中继、静音策略及峰值，按每房小时核算。语音转发不解决伴奏对齐。
- [公共资源清单](../../scripts/public-assets.mjs) 有明确白名单。试点须固定 SDK 和锁文件、校验制品完整性、登记许可与声明、更新构建及静态服务测试。可复用 [loadScript](../../src/engine-loader.js)，另缓存已成功初始化的 SDK。服务端依赖和密钥禁止进入公开包。
- 现有 voice-metrics 的 peerId 与 direct / relay 语义留给 Mesh。试点先在隔离环境用匿名汇总表分别记加入、订阅、播放和人工互听。新增线上字段或持久撤销队列需先更新协议、[数据字典](../07-architecture/数据库.md)、迁移与回退说明。未评审前不采集音频、逐人发言史或网络地址。

## 四、可拆分的实施计划

以下是任务量估算，单位为人日，含开发与对应测试，不含等待真机、外部评审或上线。优先做 0、1、2，共 **5–8 人日**。3、4 均可独立取消。

| 顺序与责任 | 产出与前置条件 | 验收与回退 |
|---|---|---|
| 0 · 测试 + 前端，1–2 | 固化两个已复现问题，建立当前版本的双机与阶梯基线。先确认受邀测试范围与 D5 目标 | 保存设备、浏览器、网络、人数、失败方向及原始次数。没有真机数据时只提交测试和未测表 |
| 1 · 前端，2–3 | 改进 B，先修播放受阻提示，再做声音自检。延用现有 Mesh | 拒麦可继续，恢复失败有提示，替换零残音。回退仅撤销声音面板改动 |
| 2 · 3D，2–3 | 改进 A，可与 1 并行。把加载与实例化两组故障分别注入 | 验证双击、场景销毁、重连、演出中恢复，不新增房间命令。关闭重试入口可保留原替身逻辑 |
| 3 · 体验 + 前端，2–3，可选 | 经可见范围评审后做改进 C。先成员列表，暂不改 3D 镜头 | 同名不串音量，虚拟配音不触发真人，低端机对比帧耗。关闭后释放所有分析节点 |
| 4a · 音频 + 服务端，2–3，有条件 | 仅当 Mesh 实测问题与多人负载有关，或 D5 要求比较成本时，抽离适配器并用模拟传输回归 | Mesh 原协议、旧客户端、断线与指标保持兼容。回退到原 mountVoice |
| 4b · 音频 + 服务端 + 测试，5–8，有条件 | 4a 通过并确认媒体处理与自建范围后，隔离试点授权、替换、撤销、异常清理与真机对照 | 旧授权失效、互听与成本同时通过才提交选型。回退时停止签发、清退并核实旧媒体，整房重新加入 Mesh，不修改业务房间 |

**D5 建议的对照实验**。同一批终端和同一套场景，2、4、6、10 人逐级测试，覆盖 Wi-Fi 与蜂窝异网、Mesh 强制 TURN、SFU 经中继、只听与全开麦、切网、后台返回和演出并发。每组至少三轮，记录方向成功数与分母，十人全开麦为 90 个发听方向。只听者不计发送方向。建议以每轮预期方向全通、退房无残音、旧授权无效为基本通过条件。分别报告点击至听到短码、切网恢复、上下行、帧耗和设备温升，样本少时列单次结果。延迟与费用上限由 D5 评审确认。若问题只来自浏览器播放或 GPU，就在相应层修复。若 Mesh 达标，停止 4a / 4b。

**交付检查**。每个改动同步 ROOM-01 / SOCIAL-01、异常用例与[放行单](../09-testing/发布验收.md)。涉及接口时同步 HTTP / WS 和兼容矩阵。试点结束提交保留 Mesh、限制语音人数或采用 SFU 三选一的实测依据。变更人数、开放范围或发布仍需单独决定。

## 五、本次证据与复验

- macOS arm64，Node.js 23.9.0。下列 12 个文件合计 61 项通过，0 失败、0 跳过。与 CI 的 Ubuntu / Node 22 环境不同。新发现的两条失败路径来自额外模拟，未计入通过数。
- 临时目录读取五个固定提交，隔离安装两个 SDK，禁用安装脚本。Node 中以随机临时密钥签发、验签，并创建和断开未连接的 Room。UMD 验证仅检查导出。VRSpace 的空引擎和 Hubs 的函数实测见上文。实验未修改项目依赖。
- 未运行整个 VRSpace 或 Hubs 平台、LiveKit 服务及其 Go 测试。未做实体手机、浏览器音频权限、真实媒体、跨网、多房、费用或生产验收。此次仅新增研究文档及索引，未执行完整 CI、打包或部署。

在项目根目录复跑相关基线（zsh 或 bash）。

```sh
node --test tests/{scene-assets,babylon-models,scene-host,scene-render-status,v2-ice,v2-voice-recovery,mvp-realtime,room-client,mvp-room,mvp-dice,show-player,mvp-metrics}.test.js
```

两个失败路径的最小复验。下面的断言记录当前现象，功能修复时需要改成目标行为。

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { SceneAssets } from './src/scene-assets.js'
import { VoiceSession } from './src/voice.js'
let calls = 0
const assets = new SceneAssets({load: async () => {
  if (++calls === 1) throw Error('temporary')
  return {dispose() {}}
}})
assert.equal(await assets.get('demo', {}), null)
assert.equal(await assets.get('demo', {}), null)
assert.equal(calls, 1)
assets.retain(new Set())
assert.ok(await assets.get('demo', {}))
assets.destroy()

const messages = []
const voice = new VoiceSession({onStatus: e => messages.push(e.text)})
voice.PeerConnection = class { connectionState = 'connected'; close() {} }
globalThis.document = {
  createElement: () => ({setAttribute() {}, remove() {}, play: async () => { throw Error('blocked') }}),
  body: {append() {}}
}
const peer = voice.makePeer('demo', 'sample', true)
peer.pc.ontrack({streams: [{}]})
await new Promise(resolve => setImmediate(resolve))
voice.report()
voice.resume()
await new Promise(resolve => setImmediate(resolve))
assert.match(messages[0], /阻止声音播放/)
assert.match(messages.at(-1), /已连接/)
voice.closePeer('demo')
JS
```

评审记录 · 2026-12-17 / ROOM-01、SOCIAL-01、CAST-01、SHOW-01 / 现行规则保持不变 / 源码及离线实验见上文 / 待前端、音频与测试复核。
