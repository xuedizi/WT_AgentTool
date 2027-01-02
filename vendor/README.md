# Babylon.js 本地依赖

运行 `npm run vendor` 获取固定版本 Babylon.js 与 glTF 加载器及其许可证。
生产环境应将生成的 JS 和许可证同域发布；缺失时网页尝试固定版本 CDN，。
不提交下载失败产生的 *.tmp 文件。Babylon.js 使用 Apache-2.0，依赖许可证随下载脚本保存。

## 本机点名依赖

以下原件保存在仓库内。网页只请求同源静态文件，不运行远程脚本。更新时先在临时目录核对上游许可、版本与 SHA-256，再替换本地文件和[摘要清单](../src/name-assets.js)（由[发布清单](../scripts/public-assets.mjs)引用），执行 `npm run verify:assets` 与[回放测试](../docs/09-testing/发布验收.md)。自 0.1.35 起，构建对七个运行文件生成 Brotli 副本，使用 `node scripts/verify-companion-runtime.mjs --published --delivery` 核对原件与解压内容。临时下载目录、音频、Python 工具及模型训练材料均不分发。

- [pkufool 的中文 Zipformer 3.3M](https://www.modelscope.cn/models/pkufool/sherpa-onnx-kws-zipformer-wenetspeech-3.3M-2024-01-01) 的 README 声明 Apache License 2.0，许可证见 [kws-LICENSE.txt](kws-LICENSE.txt)。从模型仓库取 `encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx`、`decoder-epoch-12-avg-2-chunk-16-left-64.onnx`、`joiner-epoch-12-avg-2-chunk-16-left-64.onnx` 与 `tokens.txt`。依次重命名为 kws-encoder.onnx、kws-decoder.onnx、kws-joiner.onnx 和 kws-tokens.txt，文件内容未变。字表及模型文件比对上游摘要。只取上述四项，不取演示音频。
- [ONNX Runtime Web 1.22.0](https://www.npmjs.com/package/onnxruntime-web/v/1.22.0) 取 npm 发布包 dist 目录的 ort.wasm.min.mjs、ort-wasm-simd-threaded.mjs 与 ort-wasm-simd-threaded.wasm，原样分发。保留 [MIT 许可](ort-LICENSE.txt) 和[第三方声明](ort-ThirdPartyNotices.txt)，分别来自上游 v1.22.0 的 [LICENSE](https://github.com/microsoft/onnxruntime/blob/v1.22.0/LICENSE) 与 [ThirdPartyNotices.txt](https://github.com/microsoft/onnxruntime/blob/v1.22.0/ThirdPartyNotices.txt)。
