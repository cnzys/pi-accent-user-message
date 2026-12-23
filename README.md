# pi-accent-user-message

为 [Pi](https://github.com/badlogic/pi-mono) 提供独立浅色主题 `pi-accent-user-message-light`。
主题以 Pi 1.10.0 内置 `light` 主题为基础，仅将用户消息背景 `userMessageBg` 改为暖沙色 `#EBE7E4`（内置 `light` 原为 `blueBg`），其余配色沿用内置 `light`。
已适配 `pi-tidy`：支持在其用户消息边框下恢复背景，并兼容顶部固定行。

## 配色

- 用户消息背景使用暖沙色 `#EBE7E4`（内置 `light` 原为 `blueBg`）。
- 用户消息的普通文字沿用内置 `light` 的 `userMessageText`（`text`，解析为 `#3b3f41`，对 `#EBE7E4` 对比度约 8.66:1）。
- 行内代码沿用内置 `light` 的 `mdCode`（`violet`，解析为 `#7459b4`，对 `#EBE7E4` 对比度约 4.46:1）。
- 其他界面颜色与内置 `light` 一致。

Pi 1.10.0 没有单独设置行内代码背景的主题字段，因此用户消息中的行内代码与消息正文使用相同背景。
Pi 所有 Markdown 消息的行内代码前景统一取当前主题的 `mdCode`；本主题设为与内置 `light` 相同的 `violet`，因此其他消息的行内代码颜色与内置 `light` 一致（相对内置 `light` 无变化）。

## 固定最近滚过的用户消息

在 Pi 的全屏模式（fullscreen）下，当一条用户消息的正文首行滚出视口顶部后，扩展会在视口顶部固定显示该行，并按可用宽度截断。
使用 `pi-tidy` 用户消息边框（`frame` 或 `rail`）时，跳过标题/边框行，固定第二行正文；原生渲染（无 `pi-tidy` 边框）时，跳过消息顶部自带的 1 行空白留白行，固定其后的正文首行。
当视口顶部还处于该消息的起始行或其正文首行时，固定行隐藏，以免遮住原消息；正文首行滚出视口上方后才出现。没有非空正文行可显示时不显示固定行。
点击固定行跳回该消息的原始起始位置，即消息块 OSC 133 起点：`pi-tidy` 下为边框顶行，原生下为正文上方留白行的起始位置，正文紧随其后显示。跳回后固定行随即隐藏，不会盖住跳到的内容。

全屏下可使用上/下一条语义提示快捷键 `tui.altScreen.previousPrompt`（默认 Ctrl+Shift+↑ 或 Ctrl+↑）与 `tui.altScreen.nextPrompt`（默认 Ctrl+Shift+↓ 或 Ctrl+↓）。它们按 OSC 133;A 语义块边界跳转，目标可能是用户消息，也可能是助手消息/回复块开头，并非只跳上一条用户消息。若落点恰好是用户消息起始行，固定行会隐藏；若落到助手消息块开头而上方仍有滚出视口的用户消息，固定行仍会显示在顶部。

打开搜索、对话框等其他悬浮层时，固定行会暂时隐藏。普通模式（regular）由终端管理滚动，因此不启用顶部固定功能；普通模式下不会注入本扩展的内部角色标记，普通终端输出（含退出全屏时写回终端的文本）不含该私有标记。在本主题激活时，普通模式仍会恢复用户消息背景。

当前已在 Pi 1.10.0 与 `pi-tidy` 0.14.x 下适配验证。功能依赖 `UserMessageComponent.prototype.render` 包装、`TuiAltScreen` 私有方法（如合成、鼠标处理、`doRender`）及内部 `layout`/`scrollContentLines` 结构，以及 `pi-tidy` 的内部包装约定，不属于稳定公开扩展 API。`package.json` 中 `peerDependencies` 的 `"*"` 仅是安装声明，不代表跨版本兼容保证；后续 Pi 或 `pi-tidy` 版本不一定兼容，可能表现为背景恢复或顶部固定失效、异常，待实际出现不兼容时再同步适配扩展代码。已处理与 `pi-tidy` 消息渲染包装的加载和 `/reload` 协作，重复 `/reload` 不会叠加本扩展的渲染包装层。

## pi-tidy 兼容

`pi-tidy` 绘制用户消息边框时会移除原来的背景填充。包内附带的扩展会在边框渲染完成后
重新应用 `userMessageBg`，并保留时间、图标、边框和终端图片。背景恢复只在此主题激活时生效，
切换到其他主题后不会改变它们的背景。顶部固定功能与主题无关，在其他主题的全屏模式下也可使用。

`/reload` 或会话切换/退出时会先停用扩展，并清理扩展位于顶层的原型包装。扩展仍启用时，新会话开始会自动恢复；若扩展被禁用或移除后再 `/reload`（不再有新的 `session_start`），背景恢复与顶部固定均停止生效，不会继续残留绘制。

## 安装

```bash
pi install git:github.com/cnzys/pi-accent-user-message
```

也可以通过本地目录试用，不写入 Pi 配置：

```bash
pi -e ./path/to/pi-accent-user-message
```

## 启用主题

安装包不会自动启用主题。执行 `/reload`，然后在 `/settings` 的 **Theme** 中选择
`pi-accent-user-message-light`。

也可以仅为当前启动会话启用：

```bash
pi --use-theme pi-accent-user-message-light
```

未设置 `theme` 时，Pi 默认使用随终端外观动态调整的 `system` 主题。启用这个静态浅色主题后，
用户消息和其他界面都使用主题中的静态颜色，不再跟随 `system` 动态调整。

## 开发检查

```bash
npm install
npm test
npm run typecheck
```

检查主题 JSON：

```bash
node -e "JSON.parse(require('fs').readFileSync('themes/pi-accent-user-message-light.json', 'utf8'))"
```
