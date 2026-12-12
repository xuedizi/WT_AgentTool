# 可替换 3D 引擎与资源包实施步骤

本次按五个阶段整理私人包厢的 3D 实现。默认引擎为 Babylon 8，页面使用原生 ES 模块，资源仍通过版本 1 的场景清单发布。房间协议和服务端定时是场景表现的输入。

## 1. 隔离引擎生命周期

1. 保留房间调用的 `mountScene(container, options)` 和返回的 update、resetView、cancelGesture、dispose 方法。
2. 让 `v2/scene.js` 管理快照、时间偏移、镜头、画布和重试。在 `v2/scene-engine.js` 集中选择工厂，按需加载 `v2/babylon-adapter.js`。
3. 把引擎创建、执行绘制、绘制前的道具更新、分辨率换算、网格拾取和 GPU 清理移入适配器。外层用 ready 表示首帧成功，从适配器接收 taxi 表示点中了车。
4. 用异步替身适配器通过真实挂载入口检查绘制尺寸、上车事件、恢复，以及离开后才创建完的实例是否被释放。运行 `node --test tests/scene-host.test.js`。

## 2. 让资源清单贯穿加载、预取与发布

1. 在每次场景启动时读取并校验 `assets/scene.json`，将同一份清单交给引擎、预取逻辑和布局解析。模型文件通过角色 ID 查找。
2. 在 `scripts/public-assets.mjs` 从正式 characters 和 venue 生成模型路径集合。HTTP 服务与构建共用该集合。继续限制同域路径与文件类型。
3. 构建时检查每个正式引用都有对应文件，忽略未声明模型及草稿。用替换文件名和缺失文件覆盖成功、失败两条路径。运行 `node --test tests/build.test.js tests/site.test.js tests/scene-assets.test.js`。

## 3. 将空间数据从剧情中抽离

1. 在 `src/scene-layout.js` 集中维护默认布局和字段校验，允许清单覆盖角色站位、入口、路线、舞台和点歌台。
2. 向 `v2/scene-frame.js` 传入解析后的布局。将就座、点歌、上台、回座改为查询锚点；每对座位可以提供自己的接近路径。
3. 让 Babylon 点歌屏和舞台灯消费同一布局。用不同高度的舞台、第二组座位及带绕行点的入场路线检查坐标，用原有十座测试检查默认房间。运行 `node --test tests/scene-pack.test.js tests/mvp-scene.test.js`。

## 4. 绑定角色动作与房间时钟

1. 场景帧输出业务角色、动作名和舞蹈已播放秒数。点歌、跳舞和骰盅动作有独立语义。
2. Babylon 根据角色清单选择 Rocketbox 驱动或 GLB 片段。将房间秒数换算成片段帧号，循环采样舞蹈。进入包厢、恢复绘制或异步加载结束时从当前时间开始。
3. 保留旧角色的精细骨骼回归，另用一个带动画的 GLB 测试实际导入、循环定位、退出舞蹈和地表高度。使用临时 Luna 替换包验证与其他旧骨架角色混用。运行 `node --test tests/authored-animation.test.js tests/mvp-choreography.test.js` 和 `npm run verify:companions`。

## 5. 验收与交付

1. 运行 `npm test`、`npm run check`、`npm run build`，检查 dist 中的适配器、布局模块、模型与默认引擎。
2. 使用临时本地数据库启动服务，运行镜头和点歌 Chrome 冒烟脚本。覆盖鼠标和触屏模拟、点击和拖动、丢失设备、缺少模型、轮舞、刷新以及音频失败跳过。
3. 将角色清单示例、布局字段、引擎接口和回滚步骤放入 [3D 资源交付与引擎接入](../../architecture/2026-12-07-3d-resource-and-engine.md)。同事的正式模型到位后，按指南验收材质、坐姿、脚底接触和移动端帧率。
