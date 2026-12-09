# Ying Plugins

**Ying**（底层服务端引擎与插件契约代号 Kino）官方插件二进制分发门户、多语言开发模板与公开插件市场索引仓库（`cilibang123/Ying-Plugins`）。

- **定位与分仓边界**：本仓库专用于 **Ying（通用影视 / 家庭亲友 / NAS 场景）** 的官方闭源插件分发与合规社区插件索引；未来 R18 独立姐妹产品 **Momo** 将另建独立仓库 **`Momo-Plugins`**，不在本仓库混放。
- **闭源二进制分发**：所有官方插件源码均保留在私有主仓内，本仓库仅公开发布经编译与 Ed25519 签名的 `.kplugin` 二进制成品及 `index.json` / `index.json.sig`，支持 Ying 实例免登录一键安装；第三方开发者也可直接在此查阅文档、独立打包并提交社区插件 PR。

## 开发者入口

| 我想做什么 | 从这里开始 |
| --- | --- |
| 第一次开发 Kino 插件（零门槛全指南） | [插件开发指南](docs/PLUGIN_DEVELOPMENT.md) |
| 用 AI 辅助写/调试/打包插件（Agent Skill） | [AI 插件开发技能（`kino-plugin-dev`）](skills/kino-plugin-dev/SKILL.md) |
| 15 行 POSIX Shell 写定时任务插件 | [Shell 示例（`example-shell-hello`）](examples/shell-hello-task/) |
| Python 3 标准库写通知渠道插件 | [Python 示例（`example-python-notify`）](examples/python-webhook-notify/) |
| Go 单文件交叉编译零依赖资源源插件 | [Go 示例（`example-go-search`）](examples/go-resource-search/) |
| Rust WASM 沙箱写 50 KB 全平台插件 | [Rust WASM 示例（`example-rust-wasm`）](examples/rust-wasm-minimal/) |
| 提交第三方插件首次上架或发布新版本 | [商店上架指南](CONTRIBUTING.md) |
| 3 步自建个人第三方 GitHub 插件源（免私钥、免提 PR） | [自建第三方 GitHub 插件源](CONTRIBUTING.md#6-3-步自建个人第三方-github-插件源免私钥免提-pr) |
| 复制社区插件索引条目模板 | [索引条目模板](templates/plugin.json) |
| 查阅市场索引 JSON Schema（`schema = 1`） | [条目 JSON Schema](schema/plugin-entry.schema.json) |
| 了解官方插件首批与后续规划 | [官方插件路线图](ROADMAP.md) |
| 报告安全漏洞或申请紧急下架 | [安全政策](SECURITY.md) |

## 三种运行形态快速选型

Kino 插件系统同时支持 **WASM 沙箱** 与 **原生进程（轻量一次性动作 / 全双工常驻）**，全部形态均支持**免重启热安装**与**保留数据 / 彻底清除双卸载模式**：

| 运行形态 | 清单声明 | 推荐语言 | 隔离与分发特点 | 典型适用场景 |
| --- | --- | --- | --- | --- |
| **WASM 沙箱**（官方轻量首选） | `runtime = "wasm"`（`platform = "any"`） | Rust（`kino-pdk`） | 50~100 KB 单包全平台通吃，运行在 WASI 沙箱内，细粒度宿主操作授权 | 签到任务、字幕源、片头片尾、通知渠道、轻量资源源 |
| **轻量一次性动作**（零门槛多语言） | `runtime = "exec"`<br>`protocol = "oneshot"`<br>`arch = "any"` 或具体架构 | Shell / Python / Go / Rust / 任意语言 | `stdin` JSON → `stdout` JSON + `KINO_PLUGIN_*` 环境变量；15 行即可上手；本机进程无 OS 沙箱 | 快速脚本、网盘/榜单搜索、自定义通知、个人 NAS 自动化工具 |
| **全双工常驻原生进程** | `runtime = "exec"`<br>`protocol = "kprc"`<br>`arch = "linux-x86_64"` / `"linux-aarch64"` | Rust / Go / C++ | 持久常驻子进程，基于 8 字节帧头 `KPRC` 双向多路复用 IPC；本机进程无 OS 沙箱 | Telegram MTProto 长连接采集、持续流式监听与复杂长任务 |

首次开发推荐路径：

1. 阅读[插件开发指南](docs/PLUGIN_DEVELOPMENT.md)，决定采用 `oneshot` 脚本/静态二进制还是 `wasm` 沙箱。
2. 复制对应语言的[示例目录](examples/shell-hello-task/)，修改 `kino-plugin.toml` 与实现代码。
3. 使用本仓库自带的独立打包脚本 `node scripts/pack-kplugin.mjs` 生成 `.kplugin`（**无需克隆 Kino 主仓库**），在本地 Kino 插件中心上传实测。
4. 在你自己的公开 GitHub 仓库创建版本化 Release，上传 `.kplugin` 与校验值。
5. 按[商店上架指南](CONTRIBUTING.md)新增 `plugins/<id>.json` 并提交 Pull Request。

## 插件市场索引工作方式

Kino 插件市场采用 `schema = 1` 多版本索引格式，支持版本历史（`versions[]`）、预发布（`prerelease`）、问题版本撤回（`yanked`）、权限摘要预览（`permissions_summary`）与多市场源聚合：

```text
作者公开仓库与版本化 GitHub Release（.kplugin + SHA-256）
                        │
                        ▼
             plugins/<plugin-id>.json
                        │
                        ▼  node scripts/build-catalog.mjs
        index.json  +  index.json.sig（官方 Ed25519 签名）
                        │
                        ▼
        Kino 插件中心「插件市场」→ 管理员批准抽屉 → 热安装
```

官方市场索引地址：

```text
https://raw.githubusercontent.com/cilibang123/Ying-Plugins/main/index.json
```

官方索引配套签名地址（由 Kino 内置官方公钥验签并做 `generated_at` 防回放校验）：

```text
https://raw.githubusercontent.com/cilibang123/Ying-Plugins/main/index.json.sig
```

## 责任与安全边界

请开发者与管理员清晰区分不同形态的安全模型：

- **WASM 沙箱插件（`runtime = "wasm"`）**：受 Kino WASI 沙箱隔离，仅能调用管理员明确批准的网络访问或白名单宿主操作，无法直接读取宿主机本地文件或环境变量。
- **原生可执行插件（`runtime = "exec"`）**：无论是 `oneshot` 还是 `kprc`，均以与 Kino 相同的 OS 用户权限运行，**不受操作系统级沙箱隔离**。Kino 安装批准抽屉会以醒目提示要求管理员显式知情确认后才可启用。
- **官方保留命名空间**：`kino`、`kino-*`、`kino_*` 以及 `bark`、`telegram`、`wecom`、`webhook` 为官方保留插件 ID，Kino 宿主会强制校验官方 Ed25519 签名以防冒充；第三方社区插件请使用独立非保留 ID。
- **社区责任边界**：第三方插件的源码、二进制产物、Release 可用性与后续维护由各自作者负责。本仓库维护者负责索引格式校验、基本安全审查与必要时的版本 `yanked` / 下架处理，不对第三方插件源码行为或外部服务作担保。
- **零凭据承诺**：本仓库严禁提交任何密码、Token、Cookie、115 安全密钥或签名私钥。

## 许可证

- **本仓库工具与文档**：校验脚本、打包工具、JSON Schema、开发文档与极简示例模板采用 [MIT License](LICENSE)。
- **官方插件二进制成品（`origin = "official"`）**：闭源专有软件，源码保留于私有主仓，按 [官方插件专有许可（All Rights Reserved）](LICENSE-OFFICIAL-PLUGINS.md) 仅通过本仓库 Release 分发 `.kplugin` 二进制包，免费授权于合法 Ying/Kino 实例安装使用，禁止反编译与未授权二次分发。
- **第三方社区插件（`origin = "community"`）**：各自沿用其作者声明的许可证。
