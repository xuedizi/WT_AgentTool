# 3D 资源交付与引擎接入

## 替换一个角色

1. 美术交付自包含 GLB 2.0，材质、贴图和动画片段内嵌。角色原点放到脚底，使用米作为单位，动画以原地动作为宜。场景帧负责角色在房间里的移动。
2. 将文件放到 `assets/` 下。文件和目录名使用英文字母、数字、下划线或短横线。可以给文件名加版本，例如 `assets/cast/luna-v2.glb`。
3. 在 `assets/scene.json` 的 `characters` 内替换对应角色的整条记录，保留业务 ID。下面是 Luna 使用内嵌片段时的条目。片段名区分大小写。

   ```json
   {
     "luna": {
       "url": "./assets/cast/luna-v2.glb",
       "scale": 1,
       "rotation": 0,
       "animations": {
         "idle": "Idle",
         "walk": "Walk",
         "sit": "Sit",
         "selectSong": "PressScreen",
         "dance": "Dance_A"
       }
     }
   }
   ```

4. 新模型采用片段驱动时，删除旧条目中的 `rig`。内置角色的 `rig: "rocketbox"` 选择现有程序化骨骼驱动，使用这个驱动时请省略 `animations`。两种角色可同时出现在同一房间。当前还支持 `talk`、`carry`、`shake`、`look`、`reveal` 动作。未配置映射时先按动作名查找，缺少片段时尝试当前基础姿态和待机。需要第一帧就坐稳的角色应交付可循环的坐姿片段。
5. 运行 `npm run verify:assets`。它用 Babylon NullEngine 导入并实例化所有正式角色与可选场馆，检查贴图与缓冲区是否随 GLB 内嵌，逐项检查声明的动作是否能播放，包括四位佳丽的通用动作和贝贝的摇盅、看骰、开盅动作。错误信息会给出资源 ID、文件和原因，动作错误还包含动作与片段名。CI 和 `sh deploy/aliyun/package.sh` 都执行此检查。材质、贴图与移动端画面仍需在浏览器验收。预取、加载、构建和 HTTP 服务共用清单。只在 `previews` 出现的模型留作草稿。替换完成后，在包厢里验收邀请、入座、点歌、跳舞、回座和中途刷新。回滚时恢复上一版清单和对应 GLB，再构建部署。

## 更换场馆与布局

把 `venue` 设置为包含 `url` 的模型记录，可选 `scale`、`rotation` 和 `position`。在清单顶层的 `layout` 覆盖有变化的空间数据。坐标采用完成场馆缩放、平移和旋转后的世界坐标，Y 轴向上，角度以弧度表示。

| 字段 | 格式与用途 |
| --- | --- |
| stage、consolePerformer、consoleScreen、consoleAisle | 三维坐标，分别表示舞台表演中心、歌手点歌站位、屏幕中心、点歌台通向舞台的过道点 |
| entrance、threshold、entryAisle | 三维坐标，控制介绍队伍从门外到室内的路径 |
| arrivalRoute | 按行进顺序排列的三维路径点，至少四个；前三点也用于迎宾下楼 |
| seats | 按 1 至 10 号排列的完整座位对。每项含 guest 和 companion 的 [x,z] 以及 angle，可用 approach 指定按顺序接近座位的三维路径点 |
| lineup、tableFocus | 三个介绍站位，以及入座后的注视点 |
| leftAisleX、rightAisleX、frontAisleZ、rearAisleZ | 默认寻座路线的过道坐标；指定座位的 approach 时使用该座位的路径 |

例如 `"layout": {"stage":[0,0,-2.4],"consolePerformer":[-3.8,0,-2.2],"consoleScreen":[-4.1,1.34,-2.8]}`。缺省布局见 `src/scene-layout.js`。改布局时同步摆放场馆 GLB 里的沙发、门和点歌设备。内置出租车、送桌道具、显示屏和部分剧情镜头仍按当前包厢设计；风格或结构大幅变动时，这些表现可在适配器或镜头编排中调整。

## 接入另一个引擎

房间页面通过 `mountScene()` 提交房间快照。场景控制器根据房间时钟、布局和本地音频就绪状态生成场景帧，处理拖动、回正、一次自动恢复和手动重试。新引擎实现以下工厂契约，再在 `v2/scene-engine.js` 替换默认工厂。渲染循环由宿主驱动。

```js
createAdapter(canvas, { manifest, layout, signal, onStatus, onLost })
  // Promise<{ resize, render, pick, dispose }>
```

| 接口 | 约定 |
| --- | --- |
| resize(width, height) | 设置绘制分辨率，单位为经过宿主缩放的像素 |
| render(frame) | 同步绘制一帧，成功返回 true。eye 和 target 是世界坐标；people 含业务 ID、资源 ID、位置、朝向和 action。dance 的 actionTime 是本段已播放秒数，可按片段长度取模定位 |
| pick(x, y) | 输入是画布左上角为原点的归一化坐标，出租车命中返回 taxi，未命中返回 null。引擎内部处理网格名和像素换算 |
| dispose() | 释放场景、设备、资源和监听器。初始化遇到异常时工厂负责清理部分资源；异步创建期间宿主销毁会触发 signal，已经返回的迟到实例由宿主释放 |
| onStatus(text)、onLost(error) | 报告资源诊断或设备丢失。宿主保留最新房间快照供恢复使用 |

默认实现见 `v2/babylon-adapter.js`。新引擎自行实现 GLB 导入、片段定位、材质、灯光、拾取和引擎专用效果。将其浏览器模块加入 `scripts/public-assets.mjs` 中的模块列表，若随包分发引擎文件，同步登记 vendor 文件。完成后运行 `npm test`、`npm run check` 和 `npm run build`。宿主契约测试在 `tests/scene-host.test.js`，带动画的 GLB 导入与时间定位测试在 `tests/authored-animation.test.js`。
