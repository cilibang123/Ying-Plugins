# Shell 轻量定时任务示例（`example-shell-hello`）

本示例仅依赖 POSIX `/bin/sh`（无需任何第三方依赖或编译工具链），演示 Kino `exec` + `oneshot` 一次性动作协议的最小实现。

## 目录结构

```text
shell-hello-task/
├── kino-plugin.toml   # 插件清单（runtime = "exec", protocol = "oneshot", arch = "any"）
├── bin/
│   └── plugin         # 15 行可执行 POSIX Shell 脚本
└── README.md
```

## 1. 本地直接运行验证

```bash
printf '{"task_key":"hello","trigger":"manual"}' \
  | KINO_PLUGIN_ID=example-shell-hello \
    KINO_PLUGIN_VERSION=0.1.0 \
    KINO_PLUGIN_ACTION=task.run \
    KINO_PLUGIN_TRIGGER=manual \
    KINO_PLUGIN_CONFIG_JSON='{"greeting":"你好，Kino"}' \
    ./bin/plugin
```

预期输出（合法单行 JSON）：

```json
{"summary":"Shell 示例任务执行完成（trigger=manual）","details":{"plugin_id":"example-shell-hello","trigger":"manual","received":{"task_key":"hello","trigger":"manual"}}}
```

## 2. 一键打包为 `.kplugin`

无需克隆 Kino 主仓库，使用本仓库自带的打包脚本即可生成合规的 `.kplugin`：

```bash
node ../../scripts/pack-kplugin.mjs \
  --plugin-dir . \
  --out ./example-shell-hello-0.1.0-any.kplugin
```

打包完成后会打印包体积（`size`）与 `sha256`，可直接上传至 Kino「设置 → 插件中心」免重启热安装，或填写到 `plugins/<id>.json` 提交商店审核。

## 3. 二次开发建议

复制本目录开始开发时，请至少修改：

1. `kino-plugin.toml` 中的 `[plugin].id`（必须匹配 `^[a-z][a-z0-9_-]{2,56}$`，禁止使用点号与官方保留前缀 `kino-`）；
2. `[plugin].name`、`version`、`description`、`publisher`；
3. `[provides.scheduled-task]` 的 `key`、`display-name`、`default-schedule`；
4. 若需要读取配置字段，建议切到 [Python 示例](../python-webhook-notify/) 或 [Go 示例](../go-resource-search/)，避免在 Shell 中手写复杂 JSON 解析。

完整协议与字段说明请参阅[插件开发指南](../../docs/PLUGIN_DEVELOPMENT.md)。
