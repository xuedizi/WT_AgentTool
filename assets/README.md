# 写实资产接入

安姐和三套顾客造型均使用 Microsoft Rocketbox 成人角色模型。顾客按 suit、casual、street 从 [场景清单](scene.json) 加载，选装和成员列表复用同名 JPG 渲染图。构建前可使用 `node scripts/prepare-guests.mjs` 按固定版本与摘要重新生成顾客模型，也可指定三个原始 GLB 的本地目录作为首个参数。见[转换记录](../art-sources/rocketbox/guests.json)。露娜、艾莉和可可依次使用 Girl01、Girl02 和 Girl03。这三份运行时 GLB 已统一为 1.70 米，并内嵌站立、走动、入座、交谈、点歌和轮舞动作。邀请按钮使用 assets/portraits 中的对应配图。[运行时资产许可](LICENSES.txt)

贝贝使用独立的 beibei.glb。模型内含 52 根骨骼、面部表情、三色服装材质和 13 段动画。包厢默认使用黛蓝色，介绍时使用 talk 串联挥手、说话和鞠躬，轮舞时使用 performance 串联两段舞蹈。骰局另有摇盅、看骰和开盅动作。

AiGirl 增加米拉、晴天、小棠、若溪、宁宁、夜舞、桃桃，均为成年虚拟角色。对应的七个 GLB 和七张同名 PNG 仅用于项目内改造和受邀包厢网页分发。前五位补骨骼，后两位保留来源舞段。见[输入输出摘要](../art-sources/aigirl.json)与[重建和验收步骤](../docs/05-art/美术与音频交付.md)。原模型、预览视频、参考图和导入工具不进入网页资源。

将具备使用权限的模型放入 assets，修改 scene.json 后构建。正式厅已使用 changle-weiyang 预设。以下仅为扩展示例，不是当前发布清单；替换前核对[交付规范](../docs/05-art/美术与音频交付.md)和[素材台账](../docs/08-compliance/素材台账.md)。

```json
{
  "version": 1,
  "venue": {"url":"./assets/venue/lounge.glb", "scale":1, "position":[0,0,0]},
  "characters": {
    "hostess": {"url":"./assets/characters/hostess.glb", "scale":1, "rotation":0,
      "animations":{"idle":"Idle", "walk":"Walk", "sit":"Sit", "talk":"Talk"}},
    "guest": {"url":"./assets/characters/guest.glb", "animations":{"idle":"Idle","sit":"Sit"}},
    "companion": {"url":"./assets/characters/companion.glb"},
    "luna": {"url":"./assets/characters/luna.glb"}
  }
}
```

角色优先按自身 id 匹配（如 luna），其次女性 companion、其他 guest；hostess、manager、waiter 可单独配置。缺少配置或加载失败保留替身。共用模型通过容器复制骨架和动画，避免逐帧重新建模。

## 制作规范

- 米制、Y 向上、脚底为局部原点，人物面向 +Z。清单 rotation 为弧度，scale 为正数。
- GLB 内嵌贴图和二进制数据；首次接入使用普通未压缩 GLB。Draco/KTX2 等额外解码器尚未配置，不能直接依赖。
- 角色提供 idle/walk/sit/talk 动画并映射大小写。坐姿动画应在原地保持脚底基准，匹配座位高度；需要美术实测对齐。
- 本次自动画质调节控制像素比与阴影；角色 LOD 和独立移动贴图包尚未实现，提供模型时必须先控制基础复杂度。
- venue 是完整空间替换，必须包含门与装饰；程序化桌面服务物品仍按原位置显示。坐标与 src/journey.js 路线、座位一致。
- 正式厅使用十组双人座，真人席位和虚拟角色位分开。入口、舞台、点歌台与座位坐标见 [changleLayout](../src/scene-layout.js)，真人上限见 [ROOM_CAPACITY](../src/room-capacity.js)。
- 静态烘焙灯光、精细皮肤、头发及面部口型需要在模型/材质制作阶段配置，本次替身不包含这些能力。

## 发布

npm run build 复制 scene.json、LICENSES.txt、安全路径的 .glb 与 textures/*.png；.blend、授权合同、README、凭据不发布。源美术和授权记录应单独保存。微信测试须检查模型近景、落座穿模、长时间内存、切后台、声音恢复。

## 重建人物样板

运行 `npm run prepare:character` 可从本地源文件重建安姐模型，`npm run prepare:companions` 重建旧版 MakeHuman 样板。`npm run audit:characters` 检查资源结构与预算，`npm run verify:companions` 检查 Babylon 模型导入和动作片段播放。
