# pi-accent-user-message

为 [Pi](https://github.com/badlogic/pi-mono) 提供独立浅色主题 `pi-accent-user-message-light`。
主题以 Pi 1.10.0 的内置 `light` 主题为基础，调整用户消息和行内代码的配色。
已适配 `pi-tidy`：支持在其用户消息边框下恢复背景，并兼容顶部固定行。

## 配色

- 用户消息背景使用 `#EBE7E4`。
- 用户消息的普通文字恢复为内置 `light` 主题的 `text`，解析为 `#3b3f41`，对比度为 8.66:1。
- 行内代码恢复为内置 `light` 主题的 `violet`，解析为 `#7459b4`，对比度为 4.46:1。
- 其他界面颜色保持内置 `light` 主题的值。

Pi 1.10.0 没有单独设置行内代码背景的主题字段，因此用户消息中的行内代码与消息正文使用相同背景。
`mdCode` 也会改变其他消息中行内代码的前景色。

## 固定最近滚过的用户消息

在 Pi 的全屏模式（fullscreen）下，当一条用户消息的开头滚出视口顶部后，扩展会把消息内容的一行固定在顶部。
使用 `pi-tidy` 用户消息边框时会跳过标题行，固定第二行；否则固定第一行。点击固定行即可跳回该消息的开头。
长消息只显示所选内容行，并按终端宽度截断。视口顶部已经位于某条用户消息的开头时，
固定行会隐藏，避免遮住原消息。Pi 原有的上一条消息快捷键也可用于键盘跳转。

打开搜索、对话框等其他悬浮层时，固定行会暂时隐藏。普通模式（regular）由终端管理滚动，因此不启用此功能。
该功能接入 Pi 1.10.0 的全屏渲染与滚动内部接口，升级 Pi 后可能需要同步适配。

## pi-tidy 兼容

`pi-tidy` 绘制用户消息边框时会移除原来的背景填充。包内附带的扩展会在边框渲染完成后
重新应用 `userMessageBg`，并保留时间、图标、边框和终端图片。背景恢复只在此主题激活时生效，
切换到其他主题后不会改变它们的背景。顶部固定功能与主题无关，在其他主题的全屏模式下也可使用。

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
