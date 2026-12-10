# Rust WASM 沙箱最小示例（`example-rust-wasm`）

如果你希望插件具备**真正的 WASI 沙箱隔离**、**50~100 KB 极小体积**以及**单包全平台通用（`platform = "any"`，自动兼容 Linux x86_64 / ARM64 等全部宿主机架构）**，推荐使用 Kino 官方 Rust WASM PDK（`kino-pdk`，合同版本 `^2.0`，唯一单世界 `kino:plugin@2.0.0` / `extension-plugin-v1`）。

## 1. 环境准备

安装 Rust 稳定版与 `wasm32-wasip2` 编译目标：

```bash
rustup target add wasm32-wasip2
```

> 若已安装主仓 `kino-plugin` CLI，也可直接通过 `kino-plugin new ./my-plugin --id my-plugin --name "我的插件" --publisher "Me"` 生成完整纯 Rust 脚手架（默认 `wasm`，或加 `--template kprc` 生成原生常驻模板）。

## 2. 最小 `Cargo.toml` 与源码骨架

在 Kino 官方 SDK（主仓 `sdk/rust/kino-pdk`）或独立项目中使用 `kino-pdk`：

```toml
[package]
name = "example-rust-wasm"
edition = "2024"
version = "0.1.0"

[lib]
crate-type = ["cdylib"]

[dependencies]
kino-pdk = { path = "/path/to/Kino/sdk/rust/kino-pdk" }
```

最小 `src/lib.rs` 示例（使用 2.0 单世界 `TaskPlugin` + `export_task_plugin!` 门面宏与统一宿主 API 网关）：

```rust
#![forbid(unsafe_code)]

use kino_pdk::bindings::extension_dispatch::ExtensionError;
use kino_pdk::bindings::host_log::LogLevel;
use kino_pdk::bindings::lifecycle::HealthPing;
use kino_pdk::contract::{ScheduledTaskCallReply, ScheduledTaskCallRequest};

struct ExampleWasmPlugin;

impl kino_pdk::TaskPlugin for ExampleWasmPlugin {
    fn ping() -> HealthPing {
        HealthPing {
            ok: true,
            degraded: false,
            detail: Some("example-rust-wasm".to_owned()),
        }
    }

    fn run(_req: ScheduledTaskCallRequest) -> Result<ScheduledTaskCallReply, ExtensionError> {
        let sites = kino_pdk::pt::list_sites()
            .map_err(|err| ExtensionError::permanent(format!("读取站点失败: {err}")))?;
        let summary = format!("当前已配置 {} 个 PT 站点", sites.len());
        kino_pdk::log(LogLevel::Info, &summary, None);
        Ok(ScheduledTaskCallReply {
            summary,
            details_json: None,
        })
    }
}

kino_pdk::export_task_plugin!(ExampleWasmPlugin);
```

## 3. 编译并打包为 `.kplugin`

```bash
cargo build --target wasm32-wasip2 --release

node ../../scripts/pack-kplugin.mjs \
  --plugin-dir . \
  --wasm-path target/wasm32-wasip2/release/example_rust_wasm.wasm \
  --out ./example-rust-wasm-0.1.0-any.kplugin
```

> 说明：WASM 插件清单**不得**声明 `[plugin].arch` 或 `[plugin].protocol`，市场索引中的 `artifacts[].platform` 推荐使用 `"any"`（亦支持精确标识 `"wasm32-wasip2"`）。

完整开发规范、权限声明与上架流程请参阅[插件开发指南](../../docs/PLUGIN_DEVELOPMENT.md)与[商店上架指南](../../CONTRIBUTING.md)。
