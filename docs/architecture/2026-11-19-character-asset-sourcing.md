# 写实人物样板资产准备

第二步目标：一位有骨骼、可近距离观察、可交谈和落座的写实人物；当前程序化替身不满足最终要求。

## 优先路线

优先核验 Microsoft Rocketbox 的成人角色：官方仓库提供绑定骨骼、面部能力和多精度网格，MIT 许可证允许改造与分发，须保留其版权及许可。仓库已归档，样板应固定源文件并自行验证格式与材质，不依赖后续维护。

来源：https://github.com/microsoft/Microsoft-Rocketbox
许可：https://github.com/microsoft/Microsoft-Rocketbox/blob/master/LICENSE.md
成人资源目录：https://github.com/microsoft/Microsoft-Rocketbox/tree/master/Assets/Avatars/Adults

原始 FBX 制作路线：选取成人角色源 FBX 与对应贴图，在 Blender 中只保留适用的网格精度，整理材质、动作与脚底原点，输出 GLB，映射 idle/walk/sit/talk。应先做近景、朝向和落座对齐，再扩展多角色。

后续落地：用户确认本机无模型，改用 CodePawl 的 Rocketbox 社区 GLB 转换版，已下载 business-female-01、保留 MIT 通知、离线解压并接入安姐。当前路线不依赖本机 Blender；源文件/哈希在 art-sources/rocketbox/provenance.json。自然动作和最终材质仍需精修。

## 其他核验过的来源

- MakeHuman/MPFB 核心资产为 CC0，适合原创角色基底，但需要角色制作、服装、头发、绑定和材质工作。社区第三方资产需要逐项核对。
  https://www.makehumancommunity.org/about/license.html
- Renderpeople 提供免费人物，但官方 FAQ 限制模型以可单独下载/提取的形式向第三方提供。当前 H5 GLB 静态部署不能据“免费商用”直接认定可用，因此没有下载并发布这些资产。
  https://renderpeople.com/faq/

## 样板验收

模型来源和许可留档；人物近景、眼睛头发与服装清晰；走停转身连贯；落座不悬空或穿模；合影使用同一模型；随后执行桌面及两类微信真机的画质、加载、帧率和内存检查。
