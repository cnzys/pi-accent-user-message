# pi-accent-user-message

为 [Pi](https://github.com/badlogic/pi-mono) 提供独立浅色主题 `pi-accent-user-message-light`。
主题以 Pi 1.10.0 的内置 `light` 主题为基础，调整用户消息和行内代码的配色。

## 配色

- 用户消息背景使用 `#f8f6ed`。
- 用户消息的普通文字和行内代码使用 `#705aae`，文字与消息背景的对比度为 5.16:1。
- 其他界面颜色保持内置 `light` 主题的值。

Pi 1.10.0 没有单独设置行内代码背景的主题字段，因此用户消息中的行内代码与消息正文使用相同背景。
`mdCode` 也会改变其他消息中行内代码的前景色。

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

## 检查主题文件

```bash
node -e "JSON.parse(require('fs').readFileSync('themes/pi-accent-user-message-light.json', 'utf8'))"
```
