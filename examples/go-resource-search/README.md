# Go 静态二进制资源源示例（`example-go-search`）

本示例使用纯 Go 标准库（`CGO_ENABLED=0`），交叉编译出**零动态库依赖、无 GLIBC 版本困扰**的 Linux `x86_64` 与 `aarch64` 单文件可执行程序，以 `oneshot` 动作模式对接 Kino 的 `resource_source` 能力。

## 为什么推荐 Go 写第三方 `exec` 插件？

- **零运行时依赖**：`CGO_ENABLED=0` 编出的静态 ELF 二进制可在 Debian 12、Ubuntu、Alpine、群晖 / 飞牛 / 极空间等任意 Linux NAS Docker 容器内直接运行，不要求容器内置 Python/Node。
- **跨架构一行命令**：在任意开发机上都可同时交叉编译 `linux-x86_64` 和 `linux-aarch64`。
- **实现极简**：无需实现常驻进程或多路复用 IPC，按 `stdin` JSON → `stdout` JSON 即可返回标准 `ResourceSearchCallReply`。

## 1. 本地冒烟测试

```bash
make test
```

或手动运行：

```bash
printf '{"media":{"media_type":"movie","namespace":"tmdb","value":"603"},"title":"The Matrix","year":1999}' \
  | KINO_PLUGIN_ID=example-go-search \
    KINO_PLUGIN_ACTION=resource.search \
    go run .
```

## 2. 交叉编译并一键打包 `.kplugin`

构建并打包 Linux `x86_64`：

```bash
make pack-amd64
```

构建并打包 Linux `aarch64`（ARM64 NAS，如树莓派 / RK3588 / ARM Docker）：

```bash
make pack-arm64
```

> 提示：每个目标架构打包时，`kino-plugin.toml` 中的 `[plugin].arch` 必须与 `bin/plugin` 的 ELF `e_machine` 架构完全一致（`linux-x86_64` 对应 `62`，`linux-aarch64` 对应 `183`），`scripts/pack-kplugin.mjs` 会在打包阶段自动核验。

完整协议与字段说明请参阅[插件开发指南](../../docs/PLUGIN_DEVELOPMENT.md)。
