# Babylon.js 本地依赖

运行 `npm run vendor` 获取固定版本 Babylon.js 与 glTF 加载器及其许可证。
生产环境应将生成的 JS 和许可证同域发布；缺失时网页尝试固定版本 CDN，。
不提交下载失败产生的 *.tmp 文件。Babylon.js 使用 Apache-2.0，依赖许可证随下载脚本保存。
