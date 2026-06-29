# Telegram Ollama Auto Speaker

一个可直接粘贴到 Telegram Web 浏览器控制台运行的智能发言脚本。脚本读取当前聊天窗口的最近消息，并调用本机 Ollama 中的 Qwen 模型生成简短中文回复。

## 功能

- 纯 JavaScript，无需 Node.js 或浏览器扩展
- 读取 Telegram Web 当前群组的最近消息
- 调用本地 `qwen2.5:1.5b` 生成上下文相关回复
- 自动识别近期问题并优先回答
- 随机化短句风格，过滤成员名字和明显 AI 表达
- 支持预览、单次发送、自动循环和随时停止

## 准备环境

1. 安装 [Ollama](https://ollama.com/)。
2. 下载模型：

```powershell
ollama pull qwen2.5:1.5b
```

3. 启动 Ollama：

```powershell
ollama serve
```

## 使用方法

1. 打开 [Telegram Web](https://web.telegram.org/) 并进入目标群组。
2. 按 `F12` 打开开发者工具，切换到 Console。
3. 将 `telegram-ollama-speaker.js` 的全部内容粘贴到控制台并运行。
4. 脚本默认自动启动，也可以使用下面的控制命令。

```javascript
tgSpeakerStart();       // 启动自动发言
tgSpeakerStop();        // 停止自动发言
tgSpeakerPreviewOnce(); // 只生成并预览，不发送
tgSpeakerSend();        // 立即生成并发送一次
tgSpeakerTest();        // 检查上下文、输入框和 Ollama 状态
tgSpeakerContext();     // 查看脚本抓取到的聊天上下文
```

## 配置

配置位于脚本顶部的 `config` 对象中。常用项目：

```javascript
minDelaySeconds: 200,          // 最短发送间隔
maxDelaySeconds: 200,          // 最长发送间隔
aiBaseUrl: "http://localhost:11434/v1",
aiModel: "qwen2.5:1.5b",
recentMessageCount: 10,        // 读取最近消息数量
autoStart: true,               // 粘贴后自动启动
dryRun: false                  // true 时只生成，不实际发送
```

Telegram Web 更新页面结构后，消息或输入框选择器可能需要同步调整。

## License

[MIT](LICENSE)
