# Rust WASM 沙箱最小示例（`example-rust-wasm`）

如果你希望插件具备**真正的 WASI 沙箱隔离**、**50~100 KB 极小体积**以及**单包全平台通用（`platform = "any"`，自动兼容 Linux x86_64 / ARM64 等全部宿主机架构）**，推荐使用 Kino 官方 Rust WASM PDK（`kino-pdk`）。

## 1. 环境准备

安装 Rust 稳定版与 `wasm32-wasip2` 编译目标：

```bash
rustup target add wasm32-wasip2
```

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
# 根据插件能力选择单个互斥特性：notify / task / extension
kino-pdk = { path = "/path/to/Kino/sdk/rust/kino-pdk", default-features = false, features = ["task"] }
```

最小 `src/lib.rs` 示例：

```rust
use kino_pdk::task_bindings::host_log::LogLevel;
use kino_pdk::task_bindings::host_ops;
use kino_pdk::task_bindings::lifecycle::{Guest as LifecycleGuest, HealthPing};
use kino_pdk::task_bindings::scheduled_task::{
    Guest as TaskGuest, TaskContext, TaskError, TaskOutput,
};

struct ExampleWasmPlugin;

impl LifecycleGuest for ExampleWasmPlugin {
    fn ping() -> HealthPing {
        HealthPing {
            ok: true,
            degraded: false,
            detail: Some("example-rust-wasm".to_owned()),
        }
    }
}

impl TaskGuest for ExampleWasmPlugin {
    fn run(_ctx: TaskContext) -> Result<TaskOutput, TaskError> {
        let sites = host_ops::pt_list_sites()
            .map_err(|err| TaskError::Permanent(format!("读取站点失败: {err:?}")))?;
        let summary = format!("当前已配置 {} 个 PT 站点", sites.len());
        kino_pdk::task_log(LogLevel::Info, &summary, None);
        Ok(TaskOutput {
            summary,
            details_json: None,
        })
    }
}

kino_pdk::task_bindings::export!(ExampleWasmPlugin with_types_in kino_pdk::task_bindings);
```

## 3. 编译并打包为 `.kplugin`

```bash
cargo build --target wasm32-wasip2 --release

node ../../scripts/pack-kplugin.mjs \
  --plugin-dir . \
  --wasm-path target/wasm32-wasip2/release/example_rust_wasm.wasm \
  --out ./example-rust-wasm-0.1.0-any.kplugin
```

> 说明：WASM 插件清单**不得**声明 `[plugin].arch` 或 `[plugin].protocol`，市场索引中的 `artifacts[].platform` 固定填写 `"any"`。

完整开发规范、权限声明与上架流程请参阅[插件开发指南](../../docs/PLUGIN_DEVELOPMENT.md)与[商店上架指南](../../CONTRIBUTING.md)。
