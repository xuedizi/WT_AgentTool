# Lin · 视频参考版

在支持 WebGL 2 的浏览器直接打开 Lin.html，默认显示上半身律动。拖动旋转，滚轮或双指缩放。点击全身、近景切换取景。数字键 1 到 6 切换动作，空格控制播放。Lin.mp4 可直接观看。

## 还原依据和局限

源视频为 540 × 960 的竖屏画面。对前 20.8 秒每隔两帧采样一次，共得到 312 组面部关键点。选取第 58、60、62、64、66、68、70、72 帧拟合闭口正面，归一化眼线和尺度后用中位数约束脸部网格。第 60 帧用于正面顶点着色和取景对照。通过多帧观察调整肩、腰、胯部轮廓和服饰。模型是近似重建，面部尤其眼睑、下颌、表情、发丝和原片仍有差异。侧脸深度、后脑与背面、裙摆、下肢及鞋子按基模补全。项目中的模型尺寸并非对真人身高的测量。

## 模型

Lin.glb 内嵌 52 个关节、面部形态键、服装、头发、饰品、鞋和动画。模型面朝 +Z，Y 轴朝上，单位为米。约 22.5 万三角面。建议保留顶点色 COLOR_0 以显示五官和妆容。导入后请选择动画播放，部分查看器默认使用绑定姿势。

| 快捷键 | 动画 | 秒 | 说明 |
|---|---|---|---|
| 1 | idle | 4.00 | 待机 |
| 2 | walk | 1.16 | 原地走路，前进位移由应用控制 |
| 3 | dance | 4.00 | 踏步与手臂舞动 |
| 4 | wave | 3.20 | 挥手打招呼 |
| 5 | bow | 2.40 | 欠身致意 |
| 6 | sway | 2.10 | 参考视频约第 2 秒的姿势，双手抬起随重心摆动 |

六段动画均为程序化骨骼动画，未逐帧复刻视频中的整套舞蹈。裙装和头发使用骨骼蒙皮，无实时布料或发丝模拟。衣物下方的部分身体网格已裁去。大幅度动作可能出现局部穿插，建议在目标引擎中检查效果和性能。

Materials 内含方领连衣裙的法线贴图和 ORM 数据贴图，使用线性颜色空间。ORM 的 R、G、B 分别表示环境遮蔽、粗糙度和金属度。默认黛蓝，另提供酒红、翡翠绿材质变体。查看器需支持 KHR_materials_variants 才可在 GLB 中切换。独立 HTML 已提供切换功能。

## 来源

根据用户提供的视频进行拟合。基础数据来自工作区的 MakeHuman hm08、MPFB 和 MakeHuman 系统资源，署名 Data Collection AB、Joel Palmius、Jonas Hauquier（2020），短靴作者 MRT。项目记录上述基模资源为 CC0 1.0。人物参考素材的权利独立于基模。离线预览使用 Three.js，许可见 THREE-LICENSE.txt。

## 在原工作区重建

资源包中的模型、预览、视频可独立使用。source 脚本依赖原仓库 scripts/art、tools/mpfb、art-sources 和 changle-weiyang/源码/node_modules。生成环境使用 Python 3.12、NumPy、SciPy、OpenCV、MediaPipe 0.10.21、Node、Chrome 和 FFmpeg。

资源包未附原片、原始面部裁切图和中间关键点文件。重建时在 work/Lin/source 中把 VIDEO 设为原片的绝对路径，运行以下命令。

```sh
python scan.py "$VIDEO"
python fit.py
ffmpeg -loglevel error -y -ss 2 -i "$VIDEO" -frames:v 1 -vf crop=146:190:186:218 ref.png
python build.py
node validate.cjs
node pack.cjs
node test.cjs
node reel.cjs
```
