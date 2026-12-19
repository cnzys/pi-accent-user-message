# pi-accent-user-message

为 [Pi](https://github.com/badlogic/pi-mono) 提供独立浅色主题 `pi-accent-user-message-light`。
主题以 Pi 1.10.0 的内置 `light` 主题为基础，调整用户消息和行内代码的配色。

## 配色

- 用户消息背景使用暖沙色 `okhsl(56 22% 91%)`，解析为 `#ede3dd`。
- 用户消息的普通文字恢复为内置 `light` 主题的 `text`，解析为 `#3b3f41`，对比度为 8.43:1。
- 行内代码恢复为内置 `light` 主题的 `violet`，解析为 `#7459b4`，对比度为 4.34:1。
- 其他界面颜色保持内置 `light` 主题的值。

Pi 1.10.0 没有单独设置行内代码背景的主题字段，因此用户消息中的行内代码与消息正文使用相同背景。
`mdCode` 也会改变其他消息中行内代码的前景色。

## pi-tidy 兼容

`pi-tidy` 绘制用户消息边框时会移除原来的背景填充。包内附带一个兼容扩展，在边框渲染完成后
重新应用 `userMessageBg`，并保留时间、图标、边框和终端图片。扩展只在此主题激活时生效，
切换到其他主题后不会改变它们的背景。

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
