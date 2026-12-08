# Kino 插件开发指南

本文面向插件开发者，完整说明 Kino 插件的运行形态选型、`kino-plugin.toml` 清单字段、`oneshot` 多语言动作协议、`kprc` 原生常驻协议、`.kplugin` 独立打包方法以及发布前验收清单。

- **适用宿主合同**：`contract = "^1.0"`（Kino 插件中心一期 / 二期及插件市场 `schema = 1`）
- **包格式**：标准 PKZIP 2.0 归档（`.kplugin`，≤ 50 MiB），内置 `kino-plugin.toml` 与 `SHA256SUMS`
- **默认 NAS 目标**：Linux `x86_64` 与 Linux `aarch64`（WASM 与 `oneshot` 脚本可单包声明 `any`）
- **热插拔体验**：全部运行形态均支持**免重启热安装 / 热升级**以及**保留数据 / 彻底清除双卸载模式**

---

## 1. 快速选型：我该用哪种语言和形态？

| 你想写的插件 | 推荐方案 | 优点 | 注意事项 |
| --- | --- | --- | --- |
| 10~30 行简单定时任务或外部 webhook 胶水 | **POSIX Shell**（`exec` + `oneshot` + `arch = "any"`） | 零编译、15 行可跑，见 [Shell 示例](../examples/shell-hello-task/) | 精简容器仅保证 `/bin/sh`，不适合复杂 JSON 解析 |
| 已有 Python 脚本逻辑、个人自用或带 Python 环境 | **Python 3 标准库**（`exec` + `oneshot` + `arch = "any"`） | 语法友好、零第三方包，见 [Python 示例](../examples/python-webhook-notify/) | 官方精简 Docker 镜像未必预装 Python3，公开发布前需告知或改用 Go/WASM |
| 面向所有 NAS 玩家的第三方原生插件（搜网盘、接榜单、调第三方 API） | **Go 静态单文件**（`exec` + `oneshot` + `CGO_ENABLED=0`） | 零动态库/GLIBC 依赖，一行命令编出 `linux-x86_64` + `linux-aarch64`，见 [Go 示例](../examples/go-resource-search/) | 属于本机进程，无 OS 沙箱，安装时需管理员知情确认 |
| 追求极致安全隔离、体积 50~100 KB、单包通吃全平台 | **Rust WASM 沙箱**（`runtime = "wasm"`） | 真正 WASI 沙箱隔离、可调用宿主代理操作、单包 `platform = "any"`，见 [Rust WASM 示例](../examples/rust-wasm-minimal/) | 需要安装 `wasm32-wasip2` 工具链与 `kino-pdk` |
| 需要常驻长连接（如 Telegram MTProto、双向事件流） | **Rust / Go 常驻原生**（`runtime = "exec"` + `protocol = "kprc"`） | 全双工多路复用 IPC，可主动反向调用宿主 KV/日志/通知/115 离线接口 | 需实现 `KPRC` 帧协议，仅支持具体架构 `linux-x86_64` / `linux-aarch64` |

> **安全模型说明**：`runtime = "wasm"` 运行在 Kino 托管的 WASI 沙箱内；`runtime = "exec"`（含 `oneshot` 与 `kprc`）以与 Kino 相同的 OS 用户运行，**不具备操作系统级沙箱隔离**，请严格遵守最小权限原则并在文档中透明披露外部行为。

---

## 2. `kino-plugin.toml` 完整清单规范

每个 `.kplugin` 归档根目录必须包含 `kino-plugin.toml`（UTF-8 编码，≤ 256 KiB）。Kino 宿主采用严格字段解析（`deny_unknown_fields`），**禁止写入未定义字段**，所有复合键名均使用 `kebab-case`。

### 2.1 `[plugin]` 基础元数据（必填）

| 字段 | 必填 | 类型 / 约束 | 说明 |
| --- | --- | --- | --- |
| `id` | 是 | `^[a-z][a-z0-9_-]{2,56}$` | 唯一插件 ID（3~57 位小写字母开头，仅含小写字母、数字、下划线、短横线，**禁止点号**）。禁用保留路由（`status`、`upload`、`safe-mode`、`incoming`、`system`、`retained-data`、`market`）。社区插件严禁使用官方保留 ID（`kino`、`kino-*`、`kino_*`、`bark`、`telegram`、`wecom`、`webhook`） |
| `name` | 是 | 非空字符串 | 插件中心展示名称 |
| `version` | 是 | SemVer（≤ 64 字节，禁 `+build`） | 例如 `1.0.0`、`0.2.0-beta.1` |
| `description` | 是 | 非空字符串 | 插件功能说明 |
| `publisher` | 是 | 非空字符串 | 作者或组织名称 |
| `contract` | 是 | SemVer 范围要求 | 当前宿主合同版本为 `1.0.0`，建议填写 `"^1.0"` |
| `runtime` | 否 | `"wasm"`（默认）或 `"exec"` | 执行运行时类型 |
| `protocol` | 条件 | `"kprc"`（`exec` 默认）或 `"oneshot"` | 仅 `runtime = "exec"` 可声明；`wasm` 禁止声明 |
| `arch` | 条件 | `"linux-x86_64"` / `"linux-aarch64"` / `"any"` | `wasm` 禁止声明；`exec` 必填。其中 `"any"` 仅允许配合 `protocol = "oneshot"` 的 shebang 脚本使用，`kprc` 必须声明具体 CPU 架构 |

### 2.2 `[permissions]` 权限声明

未声明的权限在运行时会被宿主拦截，管理员在安装批准抽屉中会逐条审阅权限及其升级变更差异：

```toml
[permissions]
network = true
paths = [
  "library",
  { path = "/media/downloads", mode = "read" }
]
operations = ["sources.pt.list", "notify.send"]

[[permissions.callbacks]]
endpoint = "oauth-callback"
methods = ["GET"]
mode = "oauth"
description = "接收第三方授权回调"
```

- `network`（布尔，默认 `false`）：是否允许联网访问外部 HTTP/HTTPS 服务。
- `paths`（数组，最多 64 项）：可填 `"library"`（全部媒体库只读）、`"library:<id>"`（单个媒体库，不得与 `"library"` 同用）或以 `/` 开头的规范绝对路径（禁 `.`、`..`、`/data`、`/library`），对象写法支持 `mode = "read"`（默认）或 `mode = "rw"`。
- `operations`（字符串数组，仅 `scheduled-task`、`resource-source`、`view` 或 `runtime = "exec"` 可声明）：只允许以下 8 项白名单宿主操作：

| 宿主操作名 | 风险等级 | 说明 |
| --- | --- | --- |
| `sources.pt.list` | 普通 | 读取已配置的 PT 站点摘要列表（不含 Cookie 与密钥） |
| `sources.pt.proxy` | **高敏** | 通过主程序代发 PT 站点请求（自动携带站内凭据，限定登记域名） |
| `p115.accounts.list` | 普通 | 读取已配置的 115 账号摘要列表（不含 Cookie） |
| `p115.account.proxy` | **高敏** | 通过主程序代发 115 积分与签到接口请求（与主程序共用统一防风控队列，无额外 200 次硬上限） |
| `p115.recyclebin.list` | 普通 | 分页列出指定 115 账号的回收站条目 |
| `p115.recyclebin.clear` | **高敏** | 永久清空指定 115 账号回收站（不可恢复） |
| `p115.offline.submit` | **高敏** | 向指定 115 账号已绑定媒体库或默认离线目录提交离线下载任务 |
| `notify.send` | 普通 | 通过 Kino 通知系统发送通知消息 |

- `callbacks`（最多 16 项）：声明由宿主托管的外部回调端点 `/api/v1/hooks/{plugin_id}/{endpoint}/{key}`（请求体上限 1 MiB，每分钟限流 120 次）。`methods` 支持 `GET`/`POST`/`PUT`/`PATCH`/`DELETE`，`mode` 可选 `"webhook"` 或 `"oauth"`。

### 2.3 `[limits]` 资源限额

| 字段 | 默认值 | 允许范围 | 说明 |
| --- | --- | --- | --- |
| `memory-mb` | `256` | `16` ~ `512` | 单插件内存上限（MiB） |
| `timeout-ms` | 普通 `60000`；定时/资源源 `300000` | 普通 `1000` ~ `60000`；定时/资源源 `1000` ~ `300000` | 单次调用超时（毫秒），超时后强制终止 |
| `data-dir-mb` | `2048` | `1` ~ `65536` | 插件持久化数据目录配额（MiB） |

### 2.4 `[provides.*]` 扩展能力声明（至少声明一项）

一个插件可以声明单一能力，也可以组合多项能力：

1. **定时任务 `[provides.scheduled-task]`**
   ```toml
   [provides.scheduled-task]
   key = "daily_sync"
   display-name = "每日榜单同步"
   default-schedule = "0 9 * * *"   # 标准 5 段 Cron，可选
   default-enabled = false          # 建议出厂默认关闭，待管理员配置后开启
   ```
2. **通知渠道 `[provides.notify-channel]`**
   ```toml
   [provides.notify-channel]
   key = "plugin_my-notify"         # 非官方保留 ID 必须严格等于 "plugin_<plugin.id>"
   display-name = "我的通知渠道"
   requires-secret = true           # 必须等于“是否存在 required=true 且 secret=true 的字段”
   supports-image = false
   supports-link = true

   [[provides.notify-channel.fields]]
   key = "api_token"
   label = "推送令牌"
   kind = "secret"
   required = true
   secret = true
   ```
   > 通知渠道最多允许声明 1 个 `secret = true` 字段，字段总数 1~32 个。
3. **资源源 `[provides.resource-source]`**
   ```toml
   [provides.resource-source]
   key = "my_search"
   display-name = "自定义网盘搜索"
   supports-unlock = false
   ```
4. **片头片尾提供方 `[provides.segment-provider]`**
   ```toml
   [provides.segment-provider]
   key = "my_segments"
   display-name = "自定义片头片尾源"
   ```
5. **在线字幕源 `[provides.subtitle-provider]`**
   ```toml
   [provides.subtitle-provider]
   key = "plugin_my-sub"            # 非官方保留 ID 必须严格等于 "plugin_<plugin.id>"
   display-name = "自定义字幕源"
   default-enabled = false
   default-priority = 50
   requires-secret = false
   supports-quota-probe = false

   [provides.subtitle-provider.rate-limit]
   max-concurrency = 2
   min-interval-ms = 500
   default-quota-per-minute = 30
   ```
6. **声明式管理视图 `[provides.view]`**
   ```toml
   [provides.view]
   display-name = "插件控制台"
   ```
   支持宿主安全渲染的 4 原语声明式界面（`banner`、`kv_list`、`table`、`action_button`），插件不能注入任意 HTML/JS/CSS。

### 2.5 `[[config.fields]]` 顶层配置表单

适用于定时任务、资源源、片头片尾、视图等能力的插件级配置（最多 32 个字段，字段 `key` 匹配 `^[a-z][a-z0-9_]{0,63}$`）：

| `kind` 值 | 默认值类型 | 说明 |
| --- | --- | --- |
| `text` | 字符串 | 普通单行文本 |
| `url` | 字符串 | 外部 HTTP/HTTPS 地址 |
| `local_service_url` | 字符串 | 局域网/本机服务地址 |
| `secret` | 字符串 | 密文字段（**必须同时设置 `secret = true`**，落库加密并在日志脱敏） |
| `integer` | 整数 | 数值参数 |
| `boolean` | 布尔值 | 开关项 |
| `select` | 字符串 | 单选下拉（必须提供非空 `options = [{ value = "...", label = "..." }]`） |
| `multi_select` | 字符串数组 | 多选（仅顶层 `[[config.fields]]` 支持，不可标记 `secret = true`） |

---

## 3. `oneshot` 轻量多语言动作协议

当 `[plugin]` 声明 `runtime = "exec"` 且 `protocol = "oneshot"` 时，Kino 在每次触发插件动作时启动一次 `bin/plugin` 子进程：

1. **工作目录**：设为已解包的插件包目录（只读使用，切勿向包目录写入运行期文件）。
2. **环境隔离**：宿主清空自身敏感环境变量，仅保留最小基线 `PATH`、`LANG`、`LC_ALL`、`TZ`，将 `HOME` 与 `TMPDIR` 指向插件专属持久化目录，并注入以下 `KINO_PLUGIN_*` 环境变量：

| 环境变量 | 说明 |
| --- | --- |
| `KINO_PLUGIN_ID` | 当前插件 ID |
| `KINO_PLUGIN_VERSION` | 当前已安装插件版本号 |
| `KINO_PLUGIN_DATA_DIR` | 插件专属持久化数据目录绝对路径（所有运行期状态只应写入此目录） |
| `KINO_PLUGIN_CONFIG_JSON` | 合并并解密后的插件配置 JSON 对象字符串（**严禁打印到 stdout/stderr**） |
| `KINO_PLUGIN_ACTION` | 当前触发的动作名，见下表 |
| `KINO_PLUGIN_TRIGGER` | 触发来源：`manual`（管理员手动）、`schedule`（计划调度）或 `hook`（外部回调） |

`KINO_PLUGIN_ACTION` 完整动作列表：

| 能力 | `KINO_PLUGIN_ACTION` |
| --- | --- |
| 定时任务 | `task.run` |
| 通知渠道 | `notify.send` |
| 资源源 | `resource.search`、`resource.deliver` |
| 声明式视图 | `view.render`、`view.action` |
| 字幕源 | `subtitle.search`、`subtitle.download`、`subtitle.probe_quota` |
| 片头片尾 | `segment.lookup` |
| 外部回调 | `callback.handle` |

### 3.1 标准输入（`stdin`）JSON

宿主将单条 UTF-8 JSON 写入子进程 `stdin` 并关闭写端：

- **`task.run`**：
  ```json
  { "task_key": "hello", "trigger": "manual" }
  ```
- **`notify.send`**：
  ```json
  {
    "instance_id": "inst-1",
    "category": "media",
    "severity": "info",
    "title": "新剧入库",
    "body": "《示例剧集》S01E01 已完成刮削",
    "link_url": "https://kino.local/item/1",
    "metadata": { "tmdb_id": "100" }
  }
  ```
- **`resource.search` / 其他扩展能力**：直接传入对应的 Kino DTO JSON（结构可参考 [Go 资源源示例](../examples/go-resource-search/main.go)）。

### 3.2 标准输出（`stdout`）与错误处理

- **成功退出**：退出码必须为 `0`，向 `stdout` 输出**单个合法 JSON 值**（总大小 **≤ 2 MiB**）。
  - `task.run` 同时兼容两种返回风格：
    - Kino 原生风格：`{"summary": "本次处理 10 项", "details": { "processed": 10 }}`
    - 轻量简报风格：`{"notice": "本次处理 10 项", "report": { "processed": 10 }}`
  - `notify.send` 支持：`{"receipt": "HTTP 200 OK"}` 或 `{"notice": "推送成功"}`。
  - 其他扩展能力直接返回对应的响应 DTO JSON（例如 `resource.search` 返回 `{"results": [...]}`）。
- **失败退出**：返回非 `0` 退出码，并将简短、无敏感凭据的中文/英文错误原因写入 `stderr`（上限 **≤ 256 KiB**，宿主自动脱敏后展示在执行记录中）。
- **超时强杀**：执行时间超过 `[limits].timeout-ms` 时，宿主会直接强制终止子进程并记录超时失败。

### 3.3 `arch = "any"` 脚本校验规则

当使用 `protocol = "oneshot"` 且 `arch = "any"` 分发脚本插件时，Kino 在安装验包阶段会严格核对 `bin/plugin`：

- 非空，且以 `#!` shebang 开头；
- 不含 `NUL`（`\0`）字节；
- 首行是合法 UTF-8、使用 LF 换行（禁止 Windows `CRLF` 与控制字符）、长度 **≤ 255 字节**，且解释器路径为以 `/` 开头的绝对路径、不含 `..`（如 `#!/bin/sh`、`#!/usr/bin/env python3`）；
- 解包后宿主自动赋予 `0700` 可执行权限。

---

## 4. `kprc` 全双工常驻原生协议概览

适合需要保持长连接（如 Telegram MTProto 客户端）或高频反向调用宿主能力的重型插件（`runtime = "exec"`，`protocol = "kprc"`，`arch = "linux-x86_64"` 或 `"linux-aarch64"`）：

- **帧格式**：`4 字节 ASCII 魔数 "KPRC"` + `4 字节大端无符号长度（1..=16 MiB）` + `UTF-8 JSON`（`KprcEnvelope`）。
- **启动握手**：宿主发送 `Handshake`（含 `protocol_version = 1`、`plugin_id`、`plugin_version`、`data_dir`），插件返回 `HandshakeReply`。
- **反向宿主回调**：插件在单次调用或长连接运行期间，可通过同一条双向 stdio 管道并发发起（最多 8 路）`HostLog`、`HostKv*`、`HostSecretKv*`、`HostHttpFetch`、`HostNotifySend` 及已获批的 `HostOps*` 调用。
- Rust 开发者可直接复用 Kino 主仓 `sdk/native/kino-exec-pdk` 封装。

---

## 5. 打包成 `.kplugin`（无需克隆 Kino 主仓库）

### 5.1 `.kplugin` 归档白名单结构

`.kplugin` 是一个严格的 PKZIP 2.0 归档（禁止 Zip64、禁止加密、禁止符号链接、禁止多余尾字节、压缩比 ≤ 100:1、包大小 ≤ 50 MiB、解压总大小 ≤ 200 MiB、单产物 ≤ 64 MiB）：

```text
my-plugin-1.0.0-any.kplugin (PKZIP 2.0)
├── kino-plugin.toml           # 必填：插件清单
├── plugin.wasm                # runtime = "wasm" 必填（与 bin/plugin 二选一）
├── bin/plugin                 # runtime = "exec" 必填（与 plugin.wasm 二选一）
├── SHA256SUMS                 # 必填：按 UTF-8 路径升序排列的 "<64-hex>  <path>\n"
├── SIGNATURE                  # 可选：对 SHA256SUMS 原始字节的 Ed25519 签名 JSON
├── README.md                  # 可选
├── CHANGELOG.md               # 可选
├── icon.png                   # 可选（≤ 256 KiB）
├── schema/plugin-config.json  # 可选
└── assets/...                 # 可选静态资源（仅允许 png/jpg/jpeg/webp/svg/json/css/txt/woff2）
```

> 严禁在 `.kplugin` 中打包 `data/`、运行期配置、`.git/`、任何密码/Token/Cookie/私钥或白名单以外的文件。

### 5.2 使用本仓库独立打包脚本一键出包

外部第三方作者无需克隆庞大的 Kino 主仓库，只需安装 Node.js 20+ 即可运行本仓自带的零依赖打包脚本：

```bash
# 打包脚本类 oneshot 插件（自动读取 <plugin-dir>/bin/plugin）
node scripts/pack-kplugin.mjs \
  --plugin-dir examples/shell-hello-task \
  --out ./example-shell-hello-0.1.0-any.kplugin

# 打包编译好的 Go/Rust 静态二进制插件
node scripts/pack-kplugin.mjs \
  --plugin-dir examples/go-resource-search \
  --bin-path examples/go-resource-search/bin/plugin \
  --out ./example-go-search-0.1.0-linux-x86_64.kplugin

# 打包 WASM 插件
node scripts/pack-kplugin.mjs \
  --plugin-dir examples/rust-wasm-minimal \
  --wasm-path /path/to/example_rust_wasm.wasm \
  --out ./example-rust-wasm-0.1.0-any.kplugin
```

命令成功执行后会直接打印 `size`（字节数）与 `sha256`（64 位小写 hex），添加 `--json` 可输出机器可读结果以便接入你的 CI 流水线。

---

## 6. 本地测试、热安装与双卸载核验

在提交商店上架前，请在本地 Kino 实例中完整核验以下闭环：

1. **免重启热安装**：打开 Kino「设置 → 插件中心」，上传打包好的 `.kplugin`，确认批准抽屉中显示的插件名称、运行时提示（WASM 沙箱 / 本机进程无沙箱）、能力列表与权限摘要与清单完全一致，批准启用后**无需重启 Kino** 即可触发运行。
2. **配置与密文脱敏**：保存包含 `secret = true` 的配置项后刷新页面，确认前端仅回显占位态而不回吐明文；故意触发一次错误，确认执行日志与报错信息中不包含任何密钥或完整配置 JSON。
3. **正常与异常路径**：验证正常输出、空结果、网络超时、上游返回 `4xx/5xx` 非零退出时均能优雅降级并给出人类可读错误。
4. **双模式卸载验证**：
   - **保留数据卸载**：卸载后重新安装同插件，确认持久化配置/状态按预期保留；
   - **彻底清除卸载**：彻底卸载后确认插件配置、密钥与数据目录被完全清理，无残留后台进程。

---

## 7. 发布前检查清单

- [ ] `[plugin].id` 匹配 `^[a-z][a-z0-9_-]{2,56}$`，未使用点号、保留路由或官方保留 ID
- [ ] `[plugin].version` 为合法 SemVer（无 `+build` 元数据），`contract = "^1.0"`
- [ ] `wasm` 未声明 `arch`/`protocol`；`exec` 的 `arch` 与 `bin/plugin`（ELF64 或 shebang）严格一致
- [ ] 通知渠道 / 字幕源的非官方 `provides.*.key` 严格等于 `plugin_<plugin.id>`，且 `requires-secret` 与密文字段一致
- [ ] 所有外部网络请求均设置合理超时，写操作具备幂等与去重保护
- [ ] 运行期持久化文件全部写入 `KINO_PLUGIN_DATA_DIR`，不修改插件包目录
- [ ] `stdout` 输出为 ≤ 2 MiB 的单条合法 JSON，日志与 `stderr` 绝不打印任何凭据
- [ ] 若分发 Linux ELF 二进制，已在 Debian 12（`GLIBC_2.36`）或静态编译（`CGO_ENABLED=0` / musl）下验证兼容
- [ ] 使用 `node scripts/pack-kplugin.mjs` 打包并通过完整性自检，无私货、无凭据、无符号链接
- [ ] 准备按照[商店上架指南](../CONTRIBUTING.md)提交公开 Release 与 Pull Request
