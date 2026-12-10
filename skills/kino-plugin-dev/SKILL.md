---
name: kino-plugin-dev
description: 用户想为 Kino 编写、调试、打包、升级或排查插件时使用，不管用户是否明说「插件」。覆盖通知通道、定时任务、外部字幕源、片头片尾源、资源搜索源、声明式管理视图与回调端点；涵盖运行时选型（wasm / exec oneshot / exec kprc）、统一宿主 API 网关与粗粒度 Scope、kino-plugin CLI（new/check/dev/pack/schema）、[plugins] dev_dir 本地热重载与安全底线。
---

# Kino 插件开发技能指南

你正在协助开发者或用户构建一个 **Kino 插件（`.kplugin`）**。
插件是一个普通目录，至少包含清单 `kino-plugin.toml` 与运行产物（`plugin.wasm` 或 `bin/plugin`）。开发期可通过宿主 `[plugins] dev_dir` 免打包自动热重载；发布期用 `kino-plugin pack` 生成确定性 PKZIP 2.0 `.kplugin` 包，经管理员批准权限后热加载，全程无需重启 `kinod`。

> **单一真源 Schema**：仓库内 `contracts/plugin/v1/kino-plugin.schema.json` 由 `kino-plugin schema` 直接生成，与宿主校验器共享同一份契约定义。编写或审查 `kino-plugin.toml` 时以此为准。

---

## 0. 先判断：要不要写插件、用哪条运行时路线

### 0.1 先分流
- **只是执行一次性操作**（手动扫库、建一条订阅、查状态）→ 直接用 Kino 网页或 AI 助手工具，不要写插件。
- **已有内置功能即可完成** → 优先复用内置能力；只有需要对接新外部服务、新通知渠道、新字幕/片头/资源源、或按自定义逻辑定时运行自动化任务时才写插件。
- **当前明确不支持的扩展形态**：修改主程序已有网页（播放器/详情页/首页卡片）、`permissions.act-as`、`permissions.ai`、`permissions.media-tools`、`provides.page`（整页前端应用）；遇到这类需求直接说明当前版本不支持并给出基于声明式 `[provides.view]` 的替代方案。

### 0.2 运行时选型决策树（两条主路 + 一条高级路）

| 路线 | 清单写法 | 适用场景 | 安全与体验特性 |
|---|---|---|---|
| **主路 1：WebAssembly（默认推荐）** | `runtime = "wasm"`（可省略） | 通知渠道、纯 HTTP 定时任务、字幕源、片头片尾源、资源源、声明式视图 | Wasmtime 强沙箱、跨平台单一 `plugin.wasm`、受 `[limits] memory-mb` 硬限制、内置定时任务超时上限 `300s` |
| **主路 2：原生一次性脚本/程序（`exec/oneshot`，`exec` 默认协议）** | `runtime = "exec"` + `arch = "any"`（脚本）或具体 ELF 架构（省略 `protocol` 默认即 `"oneshot"`） | Shell / Python / Node / Go 编写的外部工具调用、需调用系统命令（如 `ffmpeg`/`curl`）、或单次运行超 5 分钟（最长 **86400 秒 / 24 小时**）的定时任务 | 零常驻内存、每次调用按需拉起 `bin/plugin`、stdin/stdout JSON 协议、5 分钟免编译上手；批准时需管理员勾选信任非沙箱原生程序（官方市场官方签名包除外） |
| **高级路：常驻二进制（`exec/kprc`）** | `runtime = "exec"` + `protocol = "kprc"` + `arch = "linux-x86_64"` 或 `"linux-aarch64"` | 仅限必须维持长连接（如 MTProto / WebSocket / 长轮询）的原生编译二进制 | 独立常驻子进程 + 单向 KPRC stdio 帧协议；**必须**显式声明 `protocol = "kprc"` 且不可使用 `arch = "any"` |

> **关键提醒**：
> 1. `[limits] memory-mb` **仅对 `runtime = "wasm"` 生效**；原生 `exec` 插件不会施加此内存硬上限。
> 2. 定时任务（`scheduled-task`）与资源搜索源（`resource-source`）的 `limits.timeout-ms` 默认/上限为 `300000` ms（5 分钟），其中 `exec` 定时任务放宽至 **`86400000` ms（86400 秒 / 24 小时）**；其他扩展类型上限为 `60000` ms（60 秒）。
> 3. 调整 `[limits]`（`memory-mb` / `timeout-ms` / `data-dir-mb`）升级版本时**不再触发权限重审**；仅修改 `network` / `paths` / `operations` / `callbacks` / `[subscribes].sensitive` 会改变权限摘要。

---

## 1. 能力地图（`[provides.*]`）与 `oneshot` 动作映射

| 扩展点 | 清单段 | `exec/oneshot` 触发的 `KINO_PLUGIN_ACTION` | 典型用途 |
|---|---|---|---|
| 定时任务 | `[provides.scheduled-task]` | `task.run` | 定时巡检、自动签到、外部数据同步、批量维护 |
| 通知通道 | `[provides.notify-channel]` | `notify.send` | 推送通知到第三方 IM / Webhook / 推送服务 |
| 字幕提供方 | `[provides.subtitle-provider]` | `subtitle.search`、`subtitle.download`、`subtitle.probe_quota` | 接入第三方在线字幕检索与下载 |
| 片头片尾提供方 | `[provides.segment-provider]` | `segment.lookup` | 返回剧集片头/片尾/回顾时间段 |
| 资源搜索源 | `[provides.resource-source]` | `resource.search`、`resource.deliver` | 接入外部资源检索与投递 |
| 声明式视图 | `[provides.view]` | `view.render`、`view.action` | 在插件详情抽屉展示卡片、键值、表格与按钮动作 |
| 外部回调端点 | `[[permissions.callbacks]]` | `callback.handle` | 接收外部 OAuth / Webhook 回调（宿主按模式校验与脱敏） |
| 领域事件订阅 | `[subscribes]` | `event.handle` | 可靠消费媒体入库、删除、下载完成、订阅与完播事件（可单独声明，无需 `[provides.*]`） |

### 1.2 领域事件订阅（`[subscribes]`）与 `event.handle` 协议
- **清单写法**（纯事件监听插件可省略 `[provides.*]`）：
  ```toml
  [subscribes]
  events = ["library.item.arrived", "download.completed"]
  sensitive = ["playback.completed"] # 敏感事件须单独声明并经管理员显式批准
  ```
- **首批 6 类公开事件**：
  - 普通事件（`events`）：`library.item.arrived`（新片入库可播）、`library.item.deleted`（影片/片源被删；**仅覆盖 Kino 主动媒体删除链路，不含磁盘外删扫描下线**）、`download.completed`（下载/云离线完成，不含宿主机绝对路径）、`subscription.changed`（订阅新增/删除）、`subscription.fulfilled`（订阅收齐或洗版升级完成）。
  - 敏感事件（`sensitive`）：`playback.completed`（用户完播或手动标记已播；未声明或未经管理员批准时宿主强制拒收）。
- **投递与 ACK 规则**：
  - 按插件严格保序投递，失败按 `5 / 30 / 120 / 600 / 1800` 秒退避重试（共 6 次），用尽或永久错误进死信并推进下一条；
  - `exec/oneshot` 调用时注入 `KINO_PLUGIN_ACTION = "event.handle"` 与 `KINO_PLUGIN_TRIGGER = "event"`，`stdin` 传入事件信封 JSON，**退出码 `0` 且允许空/纯空白 `stdout`（或 `{}` JSON）即视为 ACK 成功**；非 `0` 退出触发退避重试。
  - 本地可用 `kino-plugin check ./my-plugin --run event.handle` 无宿主试跑。

### 1.1 反繁琐清单精简规则（请写出最干净的 `kino-plugin.toml`）
- `runtime = "exec"` 省略 `protocol` 默认就是 `"oneshot"`，无需再手写 `protocol = "oneshot"`；只有常驻 KPRC 才写 `protocol = "kprc"`。
- `[provides.notify-channel]` 与 `[provides.subtitle-provider]` 的 `key` 和 `requires-secret` **可省略**（宿主自动按 `plugin.id` 与必填密文字段推导；手写冗余值会给出温和警告，手写冲突值会报错）。
- `[[config.fields]]` / `[[provides.*.fields]]` 当 `kind = "secret"` 时自动推导 `secret = true`，无需重复写 `secret = true`（显式写 `secret = false` 会被拒绝以防密文降级）。
- 未知键在宿主与 `kino-plugin check` 中按向前兼容输出 warning（不会因新版本可选字段直接失败），但明确禁止的保留段（`permissions.act-as`、`permissions.ai`、`permissions.media-tools`、`provides.page`）仍严格报错。

---

## 2. 统一宿主 API 网关与粗粒度 Scope

所有插件（WASM 与 `exec`）均通过统一的宿主 API 网关与 Kino 交互，严禁直连数据库或读取宿主私密文件。

### 2.1 `exec` 运行时注入的环境变量
每次调用 `bin/plugin`（或启动常驻 `kprc` 进程）时，宿主会用白名单清理环境（仅保留 `PATH`/`LANG`/`LC_ALL`/`TZ`，并将 `HOME`/`TMPDIR` 锁定到插件专属数据目录），并注入以下变量：
- `KINO_PLUGIN_ID`：插件 ID
- `KINO_PLUGIN_VERSION`：插件版本号
- `KINO_PLUGIN_DATA_DIR`：插件独立读写数据目录（受 `data-dir-mb` 配额约束）
- `KINO_PLUGIN_CONFIG_JSON`：用户保存的非密文配置 JSON（`oneshot` 上限 64 KiB）
- `KINO_PLUGIN_ACTION`：`oneshot` 动作名（如 `task.run`、`notify.send`、`view.render`）
- `KINO_PLUGIN_TRIGGER`：触发方式（`manual` / `schedule` / `hook` / `event`）
- `KINO_PLUGIN_API_URL`：本机回环宿主 API 网关基地址（例如 `http://127.0.0.1:<port>`）
- `KINO_PLUGIN_TOKEN`：短生命周期一次性/会话作用域 Bearer Token（请求头附带 `Authorization: Bearer $KINO_PLUGIN_TOKEN`）
- `KINO_PLUGIN_PROXY_URL`（仅当 `permissions.network = true` 且系统配置了全局出站代理时注入）

`oneshot` 协议约束：
- 请求载荷以 UTF-8 JSON 通过 `stdin` 传入；
- 插件将单个合法 JSON 对象写到 `stdout`（上限 `2 MiB`）；
- 调试日志写到 `stderr`（上限 `256 KiB` / 200 行，宿主会自动做全缓冲密文脱敏后写入插件日志）；
- 退出码 `0` 视为成功，非 `0` 视为失败并采集 `stderr` 错误摘要。

### 2.2 粗粒度 Scope 白名单（`[permissions].operations`）
优先申请**最小必需**的粗粒度 Scope（由宿主依据 `tools.toml` 与 `openapi.generated.json` 单一真源编译授权，未匹配、命中 `danger = true`、`*Settings*`/`*Configuration*` 或黑名单的接口一律默认拒绝 `403`）：

| Scope | 说明 | 风险级别 |
|---|---|---|
| `library:read` | 读取媒体库、影视条目、合集、元数据与字幕状态 | 只读 |
| `library:write` | 触发扫库、修改条目元数据/字幕/片头标记或移出条目 | 高敏写操作 |
| `subscriptions:read` | 读取订阅列表、追剧进度、待审候选与 RSS 状态 | 只读 |
| `subscriptions:write` | 创建/修改/暂停/删除订阅或审批订阅任务 | 高敏写操作 |
| `organize:read` | 读取整理入库队列、识别候选与上传队列状态 | 只读 |
| `organize:write` | 触发整理入库、审批识别结果或控制上传任务 | 高敏写操作 |
| `diagnostics:read` | 读取健康检查、后台任务、定时计划与媒体诊断 | 只读 |
| `diagnostics:write` | 触发计划任务、刷新诊断、STRM 探测或恢复回收站条目 | 高敏写操作 |
| `p115:read` | 读取 115 账号摘要、网盘目录、离线任务与回收站列表（不含 Cookie） | 只读 |
| `p115:proxy` | 通过宿主代发 115 积分与签到接口请求（宿主注入 Cookie，插件不可见） | 高敏代请求 |
| `p115:recyclebin` | 永久清空指定 115 账号回收站（不可恢复） | 高敏写操作 |
| `p115:offline` | 提交 115 离线任务、重试离线、索引同步或 STRM 任务 | 高敏写操作 |
| `sources:read` | 读取站点摘要、下载器状态与基础统计（不含 Cookie/密钥） | 只读 |
| `sources:pt` | 通过宿主代发已登记站点请求（宿主注入登录凭据） | 高敏代请求 |
| `notify:send` | 通过 Kino 通知系统发送通知 | 常规写操作 |

> 向后兼容：既有的细粒度操作名（`sources.pt.list`、`sources.pt.proxy`、`p115.accounts.list`、`p115.account.proxy`、`p115.recyclebin.list`、`p115.recyclebin.clear`、`p115.offline.submit`、`notify.send`）继续受支持，严格遵循最小权限仅匹配其精确路由。

### 2.3 插件专用脱敏接口（`/api/v1/plugin-api/*`）
以下路径挂在 `$KINO_PLUGIN_API_URL` 下，携带 `Authorization: Bearer $KINO_PLUGIN_TOKEN` 调用：
- 插件持久化 KV（免申请额外 Scope）：`GET/PUT/DELETE /api/v1/plugin-api/kv/{key}`、`GET /api/v1/plugin-api/kv`
- 插件加密密文 KV（免申请额外 Scope，宿主加密落盘、响应自动登记脱敏）：`GET/PUT/DELETE /api/v1/plugin-api/secret-kv/{key}`、`GET /api/v1/plugin-api/secret-kv`
- 插件结构化日志：`POST /api/v1/plugin-api/log`（`{"level":"info","message":"..."}`）
- 系统代理信息（仅 `exec` 且 `permissions.network = true` 可用）：`GET /api/v1/plugin-api/system-proxy`
- 发送通知（需 `notify:send` 或 `notify.send`）：`POST /api/v1/plugin-api/notify/send`
- 115 / 站点脱敏代请求（需对应 Scope）：
  - `GET /api/v1/plugin-api/p115/accounts`、`POST /api/v1/plugin-api/p115/proxy`
  - `POST /api/v1/plugin-api/p115/recyclebin/list`、`POST /api/v1/plugin-api/p115/recyclebin/clear`
  - `POST /api/v1/plugin-api/p115/offline/submit`
  - `GET /api/v1/plugin-api/pt/sites`、`POST /api/v1/plugin-api/pt/proxy`
- 标准 Kino API（需对应粗粒度 Scope）：直接调用 `$KINO_PLUGIN_API_URL/api/v1/<路径>`（例如拥有 `library:read` 时调用 `GET /api/v1/libraries`）。

---

## 3. 标准开发工作流（`kino-plugin` CLI）

所有校验与打包命令均直接调用与 `kinod` 相同的契约与验包代码，确保本地通过即代表宿主可识别。

1. **生成脚手架**：
   ```bash
   kino-plugin new ./my-plugin --id my-plugin --name "我的插件" --publisher "Me" --template shell
   # 可选模板：shell（默认） | python | rust-wasm
   ```
   - 第三方插件 ID **禁止**使用官方保留命名空间：`kino`、`kino-*`、`kino_*`、`bark`、`telegram`、`wecom`、`webhook`。
   - 归档支持多文件目录结构：`bin/**`（如 `bin/plugin` + `bin/lib/helper.py`）、`LICENSE`、`locales/**`、`assets/**`、`README.md` 均可正常打包放行。

2. **本地校验 + 免宿主试跑**：
   ```bash
   kino-plugin check ./my-plugin --run task.run --config '{"greeting":"你好"}' --stdin '{}'
   ```
   - 与宿主使用同一份 `parse_manifest_with_warnings` 与 `verify_package`；
   - 成功时输出 `CHECK OK: <id>@<version> (runtime=..., protocol=..., entries=..., package_bytes=..., warnings=...)`；有告警时逐行输出 `[WARN] (<code>) <path>: <message>`，失败时以 `error: ...` 返回非零退出码；
   - `--run <action>` 会模拟注入 `KINO_PLUGIN_*` 环境变量与临时数据目录，真实执行 `bin/plugin` 并验证 `stdout` 为合法 JSON（输出 `RUN OK (<action>):` 及格式化结果；对 `view.render` 会把 `--config` 自动透传进 `stdin` 的 `config_json`）。

3. **本地热重载联调（`[plugins] dev_dir`）**：
   - 在开发环境的 `kino.toml` 中配置：
     ```toml
     [plugins]
     allow_exec_runtime = true
     dev_dir = "./dev-plugins"
     ```
   - 运行热同步（**AI 自动化单次同步请加 `--once`，避免阻塞等待**；人工交互调试可省略 `--once` 持续监听）：
     ```bash
     kino-plugin dev ./my-plugin --dev-dir /path/to/dev-plugins --once
     ```
   - 宿主通过 `notify` 文件监听 + 300ms 防抖自动重载修改后的插件，加载或运行失败仅隔离该插件，绝不影响宿主或其他插件；卸载或删除目录时自动清理能力绑定并保留用户数据目录。
   - 若数据库里已安装同名正式插件，`dev_dir` 会主动跳过并记录告警，绝不覆盖正式包。

4. **打包发布（`.kplugin`）**：
   ```bash
   kino-plugin pack ./my-plugin -o ./my-plugin-0.1.0.kplugin
   ```
   - 自动按安全黑名单过滤禁止条目（`.git/**`、顶层 `data/**`、任意位置的 `config.json`、`.env`、`.env.*`、`.DS_Store`、`__MACOSX`），生成确定性 PKZIP 2.0 归档与规范 `SHA256SUMS`，并在落盘前通过 `verify_package` 强校验。

5. **导出 JSON Schema**：
   ```bash
   kino-plugin schema -o contracts/plugin/v1/kino-plugin.schema.json
   ```

---

## 4. 硬性规范与安全底线

### 必须遵守
- **最小权限原则**：不联网就不开 `network = true`；不读写宿主目录就保持 `paths = []`；只申请实际会调用的 `operations`。
- **凭据走密文配置或 `secret-kv`**：严禁把用户的 Token、API Key、Cookie、密码硬编码在代码、清单、明文配置或日志中；表单密文字段用 `kind = "secret"`。
- **视图动作里的口令、验证码、密钥字段用 `secret` 类型**：面板只把这类字段列进 `secret_params`，宿主只对它们脱敏（插件日志、动作回复、宿主接口回包）；条目 ID、搜索词、开关等其他参数原样送达，宿主接口回包里也原样返回。
- **确定性输出与幂等**：`oneshot` 插件的 `stdout` 只输出最终一个 JSON 对象，普通日志一律输出到 `stderr`；定时任务与回调逻辑应支持安全重入。
- **保留可执行权限与辅助脚本调用约定**：`bin/plugin` 必须有可执行位（`chmod +x bin/plugin`）且首行有正确 shebang（`#!/bin/sh`、`#!/usr/bin/env python3`）或与 `plugin.arch` 匹配的 ELF64 二进制；安装正式 `.kplugin` 包后，宿主**仅对 `bin/plugin` 赋予可执行权限（`0o700`）**，包内其他文件统一落盘为 `0o600`，因此 `bin/**` 下的其他辅助脚本请统一通过 `sh` / `python3` / `source`（或 `.`）调用，以保证打包安装与 `dev_dir` 行为一致；禁止将软链接放进插件包或 `dev_dir`。
- **修改前确认影响**：调用高敏写操作（如 `p115:recyclebin`、`library:write`、`subscriptions:write`）或向生产实例安装非沙箱 `exec` 插件前，向用户清楚列出申请的权限与影响并获明确同意。

### 绝对禁止
- 试图在 `dev_dir` 或社区包中使用官方保留 ID（`kino` / `kino-*` / `kino_*` / `bark` / `telegram` / `wecom` / `webhook`）——宿主会硬拒绝。
- 把 `.git/`、运行期 `data/`、`config.json`、`.env` 等敏感或脏文件打进 `.kplugin` 包——`verify_package` 会直接拒绝。
- 试图通过环境变量、符号链接或路径遍历读取宿主配置文件、数据库、其他插件目录或 `dev_dir` 中其他插件。
- 在生产环境长期开启 `dev_dir` 或让社区/未签名 `exec` 插件跳过管理员明示同意（一键批准并启用仅限官方市场源中的官方 Ed25519 签名包）。
- 在 AI 会话里不带 `--once` 直接运行持续阻塞的 `kino-plugin dev` 监听命令。
