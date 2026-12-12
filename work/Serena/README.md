# Serena · 3D 角色

Serena 的角色设定为 27 岁。用支持 WebGL 2 的浏览器打开 Serena.html 即可离线查看，拖动旋转，滚轮缩放。数字键 1 到 5 切换动作，空格控制播放。也可以直接观看 Serena.mp4。

## 模型和动画

Serena.glb 内嵌网格、贴图、52 个骨骼关节和五段可循环的动画。Y 轴向上，角色面向 +Z，单位为米。导入后选择动画播放，部分查看器默认显示绑定姿势。

| 动画名称 | 内容 | 时长 |
|---|---|---|
| idle | 待机、转头和重心变化 | 4 秒 |
| walk | 原地步行，左右脚各一步 | 1.16 秒 |
| dance | 左右踏步、摆胯和手臂组合 | 4 秒 |
| wave | 抬右手挥手、微笑和收手 | 3.20 秒 |
| bow | 欠身致意后回正 | 2.40 秒 |

动作采用程序化骨骼动画，包含眨眼和微笑。角色位移由应用控制，行走时可以从每秒向前移动约 0.67 米开始调试。裙摆和长发采用骨骼蒙皮，无实时布料或发丝模拟。使用大幅度新动作时请检查衣物和手臂的穿插。服装下方部分身体网格已裁去。模型约 12.9 万三角面，多人同屏时建议先测试目标设备的帧率。

## 材质

Cocktail 网格绑定缎面材质，默认 Garnet 酒红。支持 KHR_materials_variants 的查看器还可切换 Midnight 午夜蓝、Jade 翡翠绿。三种配色共用短裙版型和纹理。支持 KHR_materials_sheen 的渲染器可呈现额外的织物光泽。

Materials 目录中有可单独使用的切线空间法线贴图 Satin-Normal.png 和 Satin-ORM.png。ORM 的红、绿、蓝通道依次为环境遮蔽、粗糙度、金属度。使用线性颜色空间读取数据贴图，颜色和光泽参数见 Satin.json。

## 来源及再生成

本角色基于工作区的 MakeHuman hm08、MPFB 及 MakeHuman 系统资源。基础数据署名 Data Collection AB、Joel Palmius、Jonas Hauquier（2020），短靴作者 MRT。相关源资产由项目记录为 CC0 1.0。脸部使用项目 Luna 经 OpenAI 图像工具处理的面部图集，另在顶点颜色中加入唇妆和腮红。本次定制了体型、脸型、头发、裙装、饰品、织物纹理、动作和预览。预览使用 Three.js，许可见 THREE-LICENSE.txt。

交付文件可独立使用。source 是工作区内的生成脚本，重建需要原仓库里的 scripts/art、tools/mpfb、art-sources 及 changle-weiyang/源码/node_modules。进入 work/Serena/source，依次运行以下命令。视频导出还需 Chrome 和 FFmpeg。

```sh
python3 build.py
node validate.cjs
node pack.cjs
node test.cjs
node reel.cjs
```
