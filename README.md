# 译帧 FrameLingo

[打开网页版](https://fashhhhhh.github.io/framelingo/) · [下载中文练习字幕](examples/中文练习.srt) · [查看发布记录](https://github.com/fashhhhhh/framelingo/actions)

给中文口播视频配日语字幕。可以导入已有的中文 SRT，或从 MP4 提取中文语音，逐句校对后导出带原声的字幕视频或独立 SRT。

## 第一次用

点「体验示例」打开自编的无声咖啡教学片。先找第 6 句，把日语中的 20 秒改成 30 秒，确认后跳到下一处疑点。示例译文中有两处刻意保留的数字错误。返回首页后，从「最近项目」打开「手冲咖啡入门」就能继续。

1. 拖入 MP4 或 UTF-8 中文 SRT。两种文件一起导入时沿用字幕时间码。网页首次转写需下载约 65 MB 的识别组件和模型，建议先试短片。
2. 点击时间码回放，在「修改原文」中订正中文。选中一句后可调整时间、拆分或与下一句合并。拆分默认用句内播放位置或中点。断句后可立即撤销，改字或退出项目后撤销记录会失效。
3. 手填日语，或从首页「模型状态」或校对台「AI 翻译」选择服务，填写模型 ID 和对应的个人 API Key，点击「本次启用」。先核对口吻、术语与发送预览，再确认。连续两句表达同一个意思时，可用「联合重译」比较两条候选。采用会一起替换、锁定这两句。
4. 核对数字、术语、阅读速度和时间。每秒超过 8 字、预计超过两行或可能占用过多画面时会提醒。估算以 16∶9 画面为参考。校对记录可对照最早留存的 AI 译文、标记原因并导出不含正文的统计摘要。
5. 选择日语或中日双语，导出 MP4 或 SRT。选择「MP4 视频」后，可在「字幕样式」调整字号、颜色、位置、描边和半透明底色。用预览下方的箭头检查其他句子。样式随项目自动保存，可一键恢复默认。SRT 只保存字幕与时间码。项目会记住上次成功请求下载的选项。建议用新版桌面 Chrome 或 Edge。视频编码需要浏览器支持 WebCodecs 和 H.264，内存不足、视频较大或编解码器不兼容时可用 Windows 本机版。

## 数据与密钥

网页版在当前浏览器的 IndexedDB 保存字幕、项目及修改记录。视频在本地处理，重新打开时可能需要再次关联。清除站点数据、关闭隐私窗口可能丢失项目，请及时导出。此站与同一 GitHub Pages 主机下的其他项目共享浏览器源，采用独立的存储名称。

网页版提供 [DeepSeek](https://api-docs.deepseek.com/)、[通义千问（阿里云百炼）](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope)、[Kimi](https://platform.kimi.com/docs/get-api-key) 三个预设，模型 ID 可修改。也可选择「自定义兼容接口」，填写可信的 HTTPS 基础地址（如 https://api.example.com/v1）或完整的 /chat/completions 地址。接口需支持 Bearer 密钥、浏览器跨域访问和 Chat Completions，模型需按要求返回 JSON。服务商不允许浏览器直连时，可以使用 Windows 本机版的后端配置。

密钥只在当前页面内存中使用。更换服务前点击「清除密钥」，刷新或关闭页面后密钥失效。启用只保存本页配置，不会发起模型调用。请仅在可信设备上使用。点击确认才会发送预览中的文本、编号与相关翻译设置，可能产生个人账户费用。原片、项目名称和已有日译不随请求发送。无需密钥也能转写、校对和导出。

## Windows 本机版

安装 Python 3.10 和 Node.js 24，进入项目目录双击「启动译帧.cmd」。[打开本机工作台](http://127.0.0.1:8765/)。需要语音转写时双击「安装本地转写.cmd」安装 SenseVoice 与依赖。双击「配置翻译.cmd」可在本机配置兼容 Chat Completions 的服务，密钥由本机 Python 后端读取。用完双击「停止译帧.cmd」。

本机版和网页版独立保存项目。本机数据在 data/projects，回收站在其中的 .trash。升级前建议完整备份该目录。切勿把 .env、原片、个人项目或评测记录提交到仓库。

## 构建与验证

```sh
npm ci --ignore-scripts
npm run build:pages
npm run test:pages
npm run preview:pages
```

网页构建会从 [Whisper Tiny 的 ONNX 版本](https://huggingface.co/onnx-community/whisper-tiny) 获取固定版本文件并校验摘要，已验证的本地缓存会被复用。GitHub Actions 在 main 分支提交后运行网页构建和浏览器测试，成功后只发布 web-dist 目录。模型及相关依赖的许可见 [notices](public/notices/)。

本机版执行 npm run build。Python 服务测试使用项目虚拟环境中的 pytest。npm run test:e2e 和 npm run test:translation 使用隔离数据目录与本地模拟接口。需另行准备语音测试素材和本地模型，再设置 FRAMELINGO_ASR_TESTS=1 执行本机语音测试。模拟结果不代表真实翻译质量。
