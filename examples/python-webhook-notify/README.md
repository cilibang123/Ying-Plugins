# Python 3 通知渠道示例（`example-python-notify`）

本示例仅使用 Python 3 标准库（`json`、`os`、`sys`、`urllib.request`），演示如何在 `oneshot` 动作模式下实现一个带密文配置字段的 Kino 通知渠道插件。

> **运行时提示**：由于部分精简 NAS Docker 镜像可能未预装 `python3`，如果你计划面向所有 Docker/NAS 用户公开分发，建议优先考虑零外部依赖的 [Go 静态二进制示例](../go-resource-search/) 或全平台通用的 [Rust WASM 示例](../rust-wasm-minimal/)。若在自建宿主机或带 Python 3 环境的容器中运行，本模板可直接零编译使用。

## 关键清单约定

- 非官方保留 ID 的通知渠道插件，`[provides.notify-channel].key` 必须严格等于 `plugin_<plugin.id>`（本示例为 `plugin_example-python-notify`）。
- `[provides.notify-channel].requires-secret` 必须等于「是否存在 `required = true` 且 `secret = true` 的字段」。本示例中 `bearer_token` 为可选密文字段，因此 `requires-secret = false`。
- **绝不向 `stdout` / `stderr` 打印 `bearer_token` 或完整 `KINO_PLUGIN_CONFIG_JSON`**。

## 1. 本地联调测试（预演模式）

```bash
printf '{"instance_id":"inst-1","category":"media","severity":"info","title":"新剧入库","body":"《示例剧集》S01E01 已完成刮削","link_url":"https://kino.local/item/1","metadata":{"tmdb_id":"100"}}' \
  | KINO_PLUGIN_ID=example-python-notify \
    KINO_PLUGIN_VERSION=0.1.0 \
    KINO_PLUGIN_ACTION=notify.send \
    KINO_PLUGIN_TRIGGER=manual \
    KINO_PLUGIN_CONFIG_JSON='{"webhook_url":"https://example.com/hook","dry_run":true}' \
    ./bin/plugin
```

预期输出：

```json
{"receipt": "dry_run: 已模拟推送《新剧入库》至目标端点"}
```

## 2. 一键打包为 `.kplugin`

```bash
node ../../scripts/pack-kplugin.mjs \
  --plugin-dir . \
  --out ./example-python-notify-0.1.0-any.kplugin
```

完整协议与权限说明请参阅[插件开发指南](../../docs/PLUGIN_DEVELOPMENT.md)。
