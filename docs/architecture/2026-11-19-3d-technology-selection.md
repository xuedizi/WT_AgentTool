# 商务 KTV 3D 技术选型与改造设计

日期：2026-11-19。用户已确认采用推荐方案改造。

## 目标与边界

写实商务 KTV，精细写实人物；支持电脑、手机及 iOS/Android 微信内置浏览器，链接进入，无需安装。微信内 H5 与微信小游戏是不同发布目标，本次实现 H5。手机稳定 30 FPS、电脑争取 60 FPS 为验收目标，不是已测结论。

## 方案比较

| 方案 | 优点 | 缺点 | 适用判断 |
| --- | --- | --- | --- |
| Babylon.js | 完整场景、PBR、动画、碰撞、拾取；易接现有 JS、HTML 与 WebRTC | 需迁移表现层，资产优化与微信适配仍有成本 | 当前网页升级首选 |
| Three.js | 网页整合灵活、渲染可定制、支持 GLB 与压缩资产 | 游戏控制、碰撞、动画组织需更多集成 | 团队熟悉时有竞争力 |
| Cocos Creator 3.x | 编辑器、TypeScript，覆盖 H5、小游戏与原生平台 | 需迁移场景与页面；精细皮肤、头发效果需验证 | 微信小游戏为主要渠道时优先评估 |
| Unity 6 | 角色动画、美术与场景工具成熟，适合 App | C# 迁移、网页桥接、Web 加载和内存优化成本 | App 优先或已有 Unity 团队时适合 |
| Unreal + Pixel Streaming | 复杂人物与灯光画质上限高，终端渲染压力低 | GPU、带宽、网络延迟、独立视角会话成本 | 高预算、画质优先 |
| 原生 WebGL | 保留现有轻量结构 | 模型加载、PBR、阴影、动画需要自建 | 保留为故障降级，不再作为主路线 |

Unity 6 已支持部分移动浏览器，不能以“手机不支持”排除。各引擎支持浏览器均不等于本项目已通过微信真机验收。Babylon 与 Three 的差异主要是工程组织，不是天然画质排名。最终观感由资产、材质、灯光、动作和终端性能共同决定。

参考：[Babylon](https://www.babylonjs.com/specifications/)、[Three GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html)、[Unity Web](https://docs.unity.com/en-us/engine/6000.6/manual/platform-specific/webgl/intro/browsercompatibility)、[Cocos 发布](https://docs.cocos.com/creator/3.8/manual/en/editor/publish/)、[Unreal Pixel Streaming](https://dev.epicgames.com/documentation/unreal-engine/overview-of-pixel-streaming-in-unreal-engine)。

## 决策与结构

主方案：Babylon.js（固定 8.0.0 版本）+ Blender/GLB + PBR + 资产分级 + 自适应分辨率。WebGL 为基础，不要求 WebGPU。保留 domain、stages、games、store、voice 业务接口；RoomScene 继续负责第一人称移动、路径、热点、合影和回调；BabylonRenderer 管理 GPU 场景、材质、灯光与角色；旧 WebGL 渲染只作为加载失败降级。正常模式不同时创建两个 WebGL 上下文。

依赖优先使用本地 vendor，缺失时尝试固定版本 CDN；失败回到旧渲染并显示状态。生产发布应先执行 vendor 下载脚本，将依赖同域部署，避免依赖海外 CDN。构建只复制白名单资源，不能暴露 data/rooms、凭据和工程文件。

## 画质与资产

电脑以较高渲染分辨率、实时人物阴影和适量后期为目标；手机/微信以较低像素比、有限阴影为默认，持续低帧率时降低分辨率。后台暂停循环，恢复重置计时，WebGL 上下文恢复后重建由引擎负责的资源。

资产以 assets/scene.json 为清单，可选 GLB 场景及角色。仅加载同域 assets 路径；模型须明确米制尺度、Y 向上、人物面向 +Z、脚底原点，角色提供 idle/walk/sit/talk 命名动画；动画名称可映射。场景需与现有座位、路径、门和热点坐标一致。GLB 应内嵌贴图，先在样板房校验尺度和落座对齐再上线。模型失败时保留程序化替身，清晰报告失败，不阻断建房。

当前工程没有写实 GLB、烘焙贴图、动作捕捉或预录配音。本次交付引擎迁移、PBR 程序化基线与真实 GLB 接入通道；不将替身称为最终写实人物。正式美术验收需要采购或制作具有相应使用权限的资产。

## 验证与风险

自动化覆盖业务回归、启动与降级、画质控制、资源清单校验、异步加载与释放、HTTP 发布白名单。真实 GPU 渲染、人物近景、手机发热、微信音频/麦克风、后台恢复和跨设备同步必须真机验收。

多人同步仍使用现有 GitHub 适配器；WebSocket 房间服务为另一个后续项目，不在此次 3D 迁移中暗中改写。音频仍遵循用户手势解锁及 HTTPS 麦克风授权。
