import assert from "node:assert/strict";
import crypto from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildCatalog,
  MARKET_INDEX_SIGNATURE_DOMAIN,
  parseCliArgs as parseCatalogCliArgs,
  validatePluginEntry,
} from "./build-catalog.mjs";
import { checkDocLinks } from "./check-doc-links.mjs";
import {
  computeKeyId,
  extractEd25519PublicKeyRaw,
  inspectKpluginArchive,
  MAX_PACKAGE_BYTES,
  packKplugin,
  parseCliArgs as parsePackCliArgs,
  verifySignatureEd25519,
} from "./pack-kplugin.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEST_TMP_BASE = process.env.CANVAS_TASK_ARTIFACTS || os.tmpdir();

function withTempDir(fn) {
  const dir = mkdtempSync(path.join(TEST_TMP_BASE, "ying-plugins-test-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeValidCommunityEntry(overrides = {}) {
  return {
    id: "alice-demo-task",
    name: "Alice 定时任务示例",
    summary: "测试用社区多版本插件",
    description: "用于单元测试验证多版本、预发布与撤回逻辑。",
    category: "automation",
    author: "alice",
    homepage: "https://github.com/alice/kino-demo-task",
    source: "https://github.com/alice/kino-demo-task",
    license: "MIT",
    origin: "community",
    latest: "1.1.0",
    versions: [
      {
        version: "1.0.0",
        prerelease: false,
        released_at: "2026-12-01T10:00:00Z",
        yanked: "存在边界问题，请升级至 1.1.0",
        notes: "首发版本",
        runtime: "wasm",
        capabilities: ["scheduled_task"],
        permissions_summary: {
          network: true,
          operations: ["notify.send"],
          paths: [],
          callbacks: [],
        },
        artifacts: [
          {
            platform: "any",
            url: "https://github.com/alice/kino-demo-task/releases/download/v1.0.0/alice-demo-task-1.0.0-any.kplugin",
            sha256: "a".repeat(64),
            size: 48120,
          },
        ],
      },
      {
        version: "1.2.0-beta.1",
        prerelease: true,
        released_at: "2026-12-08T10:00:00Z",
        yanked: null,
        notes: "测试版新增配置项",
        runtime: "exec",
        protocol: "oneshot",
        capabilities: ["scheduled_task"],
        permissions_summary: {
          network: true,
          operations: [],
          paths: [],
          callbacks: [],
        },
        artifacts: [
          {
            platform: "linux-x86_64",
            url: "https://github.com/alice/kino-demo-task/releases/download/v1.2.0-beta.1/alice-demo-task-1.2.0-beta.1-linux-x86_64.kplugin",
            sha256: "b".repeat(64),
            size: 1204000,
          },
          {
            platform: "linux-aarch64",
            url: "https://github.com/alice/kino-demo-task/releases/download/v1.2.0-beta.1/alice-demo-task-1.2.0-beta.1-linux-aarch64.kplugin",
            sha256: "c".repeat(64),
            size: 1150000,
          },
        ],
      },
      {
        version: "1.1.0",
        prerelease: false,
        released_at: "2026-12-05T10:00:00Z",
        yanked: null,
        notes: "修复问题并优化日志",
        runtime: "wasm",
        capabilities: ["scheduled_task"],
        permissions_summary: {
          network: true,
          operations: ["notify.send"],
          paths: [],
          callbacks: [],
        },
        artifacts: [
          {
            platform: "any",
            url: "https://github.com/alice/kino-demo-task/releases/download/v1.1.0/alice-demo-task-1.1.0-any.kplugin",
            sha256: "d".repeat(64),
            size: 51200,
          },
        ],
      },
    ],
    ...overrides,
  };
}

function makeMinimalElf64(eMachine) {
  const buf = Buffer.alloc(64);
  buf[0] = 0x7f;
  buf[1] = 0x45; // E
  buf[2] = 0x4c; // L
  buf[3] = 0x46; // F
  buf[4] = 2; // ELFCLASS64
  buf[5] = 1; // ELFDATA2LSB
  buf[6] = 1; // EV_CURRENT
  buf.writeUInt16LE(3, 16); // ET_DYN (PIE)
  buf.writeUInt16LE(eMachine, 18);
  buf.writeUInt32LE(1, 20);
  buf.writeUInt16LE(64, 52);
  return buf;
}

describe("build-catalog.mjs", () => {
  it("validates templates/plugin.json cleanly", () => {
    const templatePath = path.join(REPO_ROOT, "templates", "plugin.json");
    const parsed = JSON.parse(readFileSync(templatePath, "utf8"));
    const validated = validatePluginEntry(parsed, `${parsed.id}.json`);
    assert.equal(validated.id, "author-my-plugin");
    assert.equal(validated.origin, "community");
    assert.equal(validated.versions.length, 2);
  });

  it("builds deterministic multi-version index.json and passes --check", () => {
    withTempDir((dir) => {
      const pluginsDir = path.join(dir, "plugins");
      const outPath = path.join(dir, "index.json");
      const entryA = makeValidCommunityEntry({ id: "zeta-plugin" });
      const entryB = makeValidCommunityEntry({ id: "alpha-plugin" });

      mkdirSync(pluginsDir, { recursive: true });
      writeFileSync(path.join(pluginsDir, "zeta-plugin.json"), JSON.stringify(entryA, null, 2));
      writeFileSync(path.join(pluginsDir, "alpha-plugin.json"), JSON.stringify(entryB, null, 2));

      const res1 = buildCatalog({
        pluginsDir,
        out: outPath,
        generatedAt: "2026-12-08T15:00:00Z",
      });
      assert.equal(res1.pluginCount, 2);
      assert.equal(res1.signed, false);
      assert.equal(res1.keyId, null);

      const firstRaw = readFileSync(outPath, "utf8");
      const doc = JSON.parse(firstRaw);
      assert.equal(doc.schema, 1);
      assert.equal(doc.repository, "https://github.com/cilibang123/Ying-Plugins");
      assert.deepEqual(
        doc.plugins.map((p) => p.id),
        ["alpha-plugin", "zeta-plugin"],
      );
      // Versions sorted descending by SemVer: 1.2.0-beta.1 > 1.1.0 > 1.0.0
      assert.deepEqual(
        doc.plugins[0].versions.map((v) => v.version),
        ["1.2.0-beta.1", "1.1.0", "1.0.0"],
      );
      // Artifacts sorted ascending by platform
      assert.deepEqual(
        doc.plugins[0].versions[0].artifacts.map((a) => a.platform),
        ["linux-aarch64", "linux-x86_64"],
      );

      // Deterministic rebuild without --generated-at preserves timestamp & bytes
      buildCatalog({ pluginsDir, out: outPath });
      assert.equal(readFileSync(outPath, "utf8"), firstRaw);

      // --check passes
      const checked = buildCatalog({ pluginsDir, out: outPath, check: true });
      assert.equal(checked.pluginCount, 2);

      // Tampering index.json fails --check
      writeFileSync(outPath, firstRaw.replace("Alice 定时任务示例", "篡改名称"));
      assert.throws(
        () => buildCatalog({ pluginsDir, out: outPath, check: true }),
        /--check 失败/,
      );
    });
  });

  it("rejects community submissions spoofing reserved official IDs (kino, kino-*, kino_*, bark, etc.)", () => {
    for (const badId of [
      "kino",
      "kino-fake",
      "kino_fake",
      "kino-p115-checkin",
      "bark",
      "telegram",
      "wecom",
      "webhook",
    ]) {
      const entry = makeValidCommunityEntry({ id: badId, origin: "community" });
      assert.throws(
        () => validatePluginEntry(entry, `${badId}.json`, { allowOfficial: false }),
        /严禁冒用官方保留 ID/,
      );
    }

    // Even claiming origin="official" without --allow-official must be rejected
    const spoofedOfficial = makeValidCommunityEntry({ id: "kino-spoof", origin: "official" });
    assert.throws(
      () => validatePluginEntry(spoofedOfficial, "kino-spoof.json", { allowOfficial: false }),
      /--allow-official/,
    );

    // Allowed when explicitly running with --allow-official (including closed-source Proprietary license & source: null)
    const closedOfficial = makeValidCommunityEntry({
      id: "kino-spoof",
      origin: "official",
      source: null,
      license: "Proprietary",
    });
    const allowed = validatePluginEntry(closedOfficial, "kino-spoof.json", { allowOfficial: true });
    assert.equal(allowed.id, "kino-spoof");
    assert.equal(allowed.origin, "official");
    assert.equal(allowed.license, "Proprietary");
    assert.equal(allowed.source, null);
  });

  it("rejects dotted plugin IDs, non-HTTPS URLs, mutable latest URLs, bad SHA-256, and oversized packages", () => {
    // Dotted ID rejected (PG constraint) & host route ID "market" rejected (105-1 P1-5)
    assert.throws(
      () => validatePluginEntry(makeValidCommunityEntry({ id: "alice.dotted" }), "alice.dotted.json"),
      /禁止点号/,
    );
    assert.throws(
      () => validatePluginEntry(makeValidCommunityEntry({ id: "market" }), "market.json"),
      /宿主保留路由名称/,
    );

    // Filename != id rejected
    assert.throws(
      () => validatePluginEntry(makeValidCommunityEntry(), "wrong-name.json"),
      /文件名必须严格等于/,
    );

    // Non-HTTPS artifact URL rejected
    const httpEntry = makeValidCommunityEntry();
    httpEntry.versions[2].artifacts[0].url = "http://example.com/releases/v1.1.0/a.kplugin";
    assert.throws(
      () => validatePluginEntry(httpEntry, `${httpEntry.id}.json`),
      /必须使用 https:\/\//,
    );

    // Mutable /releases/latest/ URL rejected
    const latestUrlEntry = makeValidCommunityEntry();
    latestUrlEntry.versions[2].artifacts[0].url =
      "https://github.com/alice/repo/releases/latest/download/a.kplugin";
    assert.throws(
      () => validatePluginEntry(latestUrlEntry, `${latestUrlEntry.id}.json`),
      /禁止使用可覆盖的 latest 链接/,
    );

    // Bad SHA-256 (uppercase / short) rejected
    const badShaEntry = makeValidCommunityEntry();
    badShaEntry.versions[2].artifacts[0].sha256 = "A".repeat(64);
    assert.throws(
      () => validatePluginEntry(badShaEntry, `${badShaEntry.id}.json`),
      /64 位小写十六进制/,
    );

    // Oversized package > 50 MiB rejected
    const hugeEntry = makeValidCommunityEntry();
    hugeEntry.versions[2].artifacts[0].size = MAX_PACKAGE_BYTES + 1;
    assert.throws(
      () => validatePluginEntry(hugeEntry, `${hugeEntry.id}.json`),
      /50 MiB/,
    );

    // latest pointing to yanked version rejected
    const yankedLatest = makeValidCommunityEntry({ latest: "1.0.0" });
    assert.throws(
      () => validatePluginEntry(yankedLatest, `${yankedLatest.id}.json`),
      /已被标记为 yanked/,
    );

    // Duplicate SemVer rejected
    const dupVer = makeValidCommunityEntry();
    dupVer.versions.push({ ...dupVer.versions[2] });
    assert.throws(
      () => validatePluginEntry(dupVer, `${dupVer.id}.json`),
      /重复版本号/,
    );

    // Non-105-1 category values (e.g. legacy "task" / "utility") rejected
    for (const badCat of ["task", "utility", "integration"]) {
      assert.throws(
        () => validatePluginEntry(makeValidCommunityEntry({ category: badCat }), "alice-demo-task.json"),
        /category 无效/,
      );
    }

    // Kebab-case capability rejected with snake_case hint
    const kebabCap = makeValidCommunityEntry();
    kebabCap.versions[2].capabilities = ["segment-provider"];
    assert.throws(
      () => validatePluginEntry(kebabCap, `${kebabCap.id}.json`),
      /snake_case.*segment_provider/,
    );

    // WASM accepts wasm32-wasip2 and rejects linux-x86_64; exec rejects wasm32-wasip2
    const wasmTargetEntry = makeValidCommunityEntry();
    wasmTargetEntry.versions[2].artifacts[0].platform = "wasm32-wasip2";
    assert.equal(
      validatePluginEntry(wasmTargetEntry, `${wasmTargetEntry.id}.json`).versions[1].artifacts[0].platform,
      "wasm32-wasip2",
    );

    const badWasmPlatform = makeValidCommunityEntry();
    badWasmPlatform.versions[2].artifacts[0].platform = "linux-x86_64";
    assert.throws(
      () => validatePluginEntry(badWasmPlatform, `${badWasmPlatform.id}.json`),
      /wasm 运行时插件仅允许/,
    );

    const badExecPlatform = makeValidCommunityEntry();
    badExecPlatform.versions[1].artifacts[0].platform = "wasm32-wasip2";
    assert.throws(
      () => validatePluginEntry(badExecPlatform, `${badExecPlatform.id}.json`),
      /exec 运行时不允许使用 wasm32-wasip2/,
    );
  });

  it("signs index.json with ephemeral Ed25519 key pair and verifies index.json.sig", () => {
    withTempDir((dir) => {
      const pluginsDir = path.join(dir, "plugins");
      mkdirSync(pluginsDir, { recursive: true });
      const entry = makeValidCommunityEntry({ id: "kino-theintrodb", origin: "official" });
      writeFileSync(path.join(pluginsDir, "kino-theintrodb.json"), JSON.stringify(entry, null, 2));

      const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
      const privPem = privateKey.export({ type: "pkcs8", format: "pem" });
      const pubPem = publicKey.export({ type: "spki", format: "pem" });
      const expectedKeyId = computeKeyId(extractEd25519PublicKeyRaw(publicKey));

      const privPath = path.join(dir, "ephemeral-ed25519.pem");
      const pubPath = path.join(dir, "ephemeral-ed25519.pub.pem");
      writeFileSync(privPath, privPem, { mode: 0o600 });
      chmodSync(privPath, 0o600);
      writeFileSync(pubPath, pubPem, { mode: 0o644 });

      const outPath = path.join(dir, "index.json");
      const sigPath = path.join(dir, "index.json.sig");

      const res = buildCatalog({
        pluginsDir,
        out: outPath,
        sigOut: sigPath,
        signingKeyFile: privPath,
        allowOfficial: true,
        generatedAt: "2026-12-08T16:00:00Z",
      });

      assert.equal(res.signed, true);
      assert.equal(res.keyId, expectedKeyId);

      const indexBytes = readFileSync(outPath);
      const sigBytes = readFileSync(sigPath);
      const verified = verifySignatureEd25519(
        indexBytes,
        sigBytes,
        pubPem,
        MARKET_INDEX_SIGNATURE_DOMAIN,
      );
      assert.equal(verified.valid, true);
      assert.equal(verified.keyId, expectedKeyId);

      // Raw signature without domain prefix MUST fail domain-separated verification (105-1 P1-1)
      assert.throws(() => verifySignatureEd25519(indexBytes, sigBytes, pubPem), /验证失败/);

      // --check with --verify-key-file succeeds
      const checked = buildCatalog({
        pluginsDir,
        out: outPath,
        sigOut: sigPath,
        verifyKeyFile: pubPath,
        allowOfficial: true,
        check: true,
      });
      assert.equal(checked.signed, true);
      assert.equal(checked.keyId, expectedKeyId);

      // Tampering index.json fails Ed25519 verification
      const tampered = Buffer.from(indexBytes.toString("utf8").replace("首发版本", "篡改版本"), "utf8");
      assert.throws(
        () => verifySignatureEd25519(tampered, sigBytes, pubPem, MARKET_INDEX_SIGNATURE_DOMAIN),
        /验证失败/,
      );

      // Extra unknown fields in index.json.sig rejected (matches Rust RawSignature deny_unknown_fields)
      const parsedSig = JSON.parse(sigBytes.toString("utf8"));
      const sigWithExtra = Buffer.from(
        JSON.stringify({ ...parsedSig, algorithm: "ed25519" }),
        "utf8",
      );
      assert.throws(
        () => verifySignatureEd25519(indexBytes, sigWithExtra, pubPem, MARKET_INDEX_SIGNATURE_DOMAIN),
        /只能包含/,
      );
      writeFileSync(sigPath, sigWithExtra);
      assert.throws(
        () =>
          buildCatalog({
            pluginsDir,
            out: outPath,
            sigOut: sigPath,
            allowOfficial: true,
            check: true,
          }),
        /只能包含/,
      );
      writeFileSync(sigPath, sigBytes);
      assert.equal(existsSync(sigPath), true);

      // Unsigned rebuild MUST remove stale index.json.sig (P2-4)
      const unsignedRes = buildCatalog({
        pluginsDir,
        out: outPath,
        sigOut: sigPath,
        allowOfficial: true,
        generatedAt: "2026-12-08T16:05:00Z",
      });
      assert.equal(unsignedRes.signed, false);
      assert.equal(existsSync(sigPath), false);

      // World-readable private key file rejected
      chmodSync(privPath, 0o644);
      assert.throws(
        () =>
          buildCatalog({
            pluginsDir,
            out: outPath,
            signingKeyFile: privPath,
            allowOfficial: true,
          }),
        /权限过宽/,
      );

      // Raw signing key CLI flag rejected
      assert.throws(() => parseCatalogCliArgs(["--signing-key", "secret"]), /禁止通过命令行参数传递私钥/);
    });
  });
});

describe("pack-kplugin.mjs", () => {
  it("packs examples/shell-hello-task and examples/python-webhook-notify into valid .kplugin archives", () => {
    withTempDir((dir) => {
      const shellOut = path.join(dir, "shell.kplugin");
      const shellRes = packKplugin({
        pluginDir: path.join(REPO_ROOT, "examples", "shell-hello-task"),
        out: shellOut,
      });
      assert.equal(shellRes.id, "example-shell-hello");
      assert.equal(shellRes.runtime, "exec");
      assert.equal(shellRes.protocol, "oneshot");
      assert.equal(shellRes.platform, "any");
      assert.match(shellRes.sha256, /^[a-f0-9]{64}$/);
      assert.ok(shellRes.size > 0);

      const shellEntries = inspectKpluginArchive(readFileSync(shellOut));
      assert.ok(shellEntries.has("kino-plugin.toml"));
      assert.ok(shellEntries.has("bin/plugin"));
      assert.ok(shellEntries.has("SHA256SUMS"));

      // Pack python example with ephemeral Ed25519 signature
      const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
      const privPath = path.join(dir, "pack-test.pem");
      writeFileSync(privPath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
      chmodSync(privPath, 0o600);

      const pyOut = path.join(dir, "python.kplugin");
      const pyRes = packKplugin({
        pluginDir: path.join(REPO_ROOT, "examples", "python-webhook-notify"),
        out: pyOut,
        signingKeyFile: privPath,
      });
      assert.equal(pyRes.id, "example-python-notify");
      assert.equal(pyRes.signed, true);

      const pyEntries = inspectKpluginArchive(readFileSync(pyOut));
      assert.ok(pyEntries.has("SIGNATURE"));
      const sigCheck = verifySignatureEd25519(
        pyEntries.get("SHA256SUMS"),
        pyEntries.get("SIGNATURE"),
        publicKey,
      );
      assert.equal(sigCheck.valid, true);
      assert.equal(sigCheck.keyId, pyRes.keyId);
    });
  });

  it("validates ELF64 arch matching for exec binaries and rejects bad shebang / raw key flags", () => {
    withTempDir((dir) => {
      const elfDir = path.join(dir, "elf-plugin");
      mkdirSync(path.join(elfDir, "bin"), { recursive: true });
      writeFileSync(
        path.join(elfDir, "kino-plugin.toml"),
        `[plugin]
id = "test-elf-plugin"
name = "ELF 测试"
version = "0.1.0"
description = "测试 ELF 架构校验"
publisher = "Test"
contract = "^1.0"
runtime = "exec"
protocol = "oneshot"
arch = "linux-x86_64"

[permissions]
network = false

[provides.scheduled-task]
key = "run"
display-name = "测试任务"
`,
      );

      // Matching x86_64 ELF passes
      const x64Bin = path.join(elfDir, "bin", "plugin");
      writeFileSync(x64Bin, makeMinimalElf64(62));
      const ok = packKplugin({ pluginDir: elfDir, out: path.join(dir, "ok-x64.kplugin") });
      assert.equal(ok.platform, "linux-x86_64");

      // Mismatched aarch64 ELF fails
      writeFileSync(x64Bin, makeMinimalElf64(183));
      assert.throws(
        () => packKplugin({ pluginDir: elfDir, out: path.join(dir, "bad.kplugin") }),
        /e_machine=183.*不匹配/,
      );

      // Shebang script with explicit arch = "linux-x86_64" fails with hint to use arch = "any"
      writeFileSync(x64Bin, "#!/bin/sh\necho '{}'\n");
      assert.throws(
        () => packKplugin({ pluginDir: elfDir, out: path.join(dir, "bad-shebang-arch.kplugin") }),
        /arch.*any/,
      );

      // arch = "any" without shebang fails
      const badScriptDir = path.join(dir, "bad-script");
      mkdirSync(path.join(badScriptDir, "bin"), { recursive: true });
      writeFileSync(
        path.join(badScriptDir, "kino-plugin.toml"),
        `[plugin]
id = "test-bad-script"
name = "无 shebang 测试"
version = "0.1.0"
description = "测试 shebang 校验"
publisher = "Test"
contract = "^1.0"
runtime = "exec"
protocol = "oneshot"
arch = "any"

[permissions]
network = false

[provides.scheduled-task]
key = "run"
display-name = "测试任务"
`,
      );
      writeFileSync(path.join(badScriptDir, "bin", "plugin"), "echo no-shebang\n");
      assert.throws(
        () => packKplugin({ pluginDir: badScriptDir, out: path.join(dir, "bad-script.kplugin") }),
        /shebang/,
      );

      // P1-2: reject CRLF, ASCII control chars, >255B shebang line, relative paths, and `..` segments
      for (const [content, expectedErr] of [
        ["#!/bin/sh\r\necho hi\n", /CRLF/],
        ["#!/bin/sh\x07\necho hi\n", /控制字符/],
        [`#!/${"a".repeat(253)}\necho hi\n`, /255 字节/],
        ["#!python3\nprint('{}')\n", /绝对路径/],
        ["#!./run.sh\necho hi\n", /绝对路径/],
        ["#!/\necho hi\n", /绝对路径/],
        ["#!/usr/bin/../bin/sh\necho hi\n", /\.\./],
      ]) {
        writeFileSync(path.join(badScriptDir, "bin", "plugin"), content);
        assert.throws(
          () => packKplugin({ pluginDir: badScriptDir, out: path.join(dir, "bad-script.kplugin") }),
          expectedErr,
        );
      }

      // kprc + arch = "any" fails; wasm + protocol fails
      writeFileSync(
        path.join(badScriptDir, "kino-plugin.toml"),
        `[plugin]
id = "test-bad-kprc"
name = "kprc 禁 any 测试"
version = "0.1.0"
description = "测试 kprc 禁 any"
publisher = "Test"
contract = "^1.0"
runtime = "exec"
protocol = "kprc"
arch = "any"

[permissions]
network = false

[provides.scheduled-task]
key = "run"
display-name = "测试任务"
`,
      );
      writeFileSync(path.join(badScriptDir, "bin", "plugin"), "#!/bin/sh\necho '{}'\n");
      assert.throws(
        () => packKplugin({ pluginDir: badScriptDir, out: path.join(dir, "bad-kprc.kplugin") }),
        /protocol = "oneshot"/,
      );

      writeFileSync(
        path.join(badScriptDir, "kino-plugin.toml"),
        `[plugin]
id = "test-bad-wasm"
name = "wasm 禁 protocol 测试"
version = "0.1.0"
description = "测试 wasm 禁 protocol"
publisher = "Test"
contract = "^1.0"
runtime = "wasm"
protocol = "oneshot"

[permissions]
network = false

[provides.scheduled-task]
key = "run"
display-name = "测试任务"
`,
      );
      writeFileSync(path.join(badScriptDir, "plugin.wasm"), Buffer.from([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
      assert.throws(
        () => packKplugin({ pluginDir: badScriptDir, out: path.join(dir, "bad-wasm.kplugin") }),
        /wasm 运行时插件不允许声明 \[plugin\]\.protocol/,
      );

      assert.throws(() => parsePackCliArgs(["--private-key", "xxx"]), /禁止通过命令行参数传递私钥/);
    });
  });
});

describe("plugin icon asset validation", () => {
  it("accepts valid icon metadata and rejects oversized, non-HTTPS, or unsupported extensions", () => {
    const valid = makeValidCommunityEntry({
      icon: {
        url: "https://raw.githubusercontent.com/cilibang123/Ying-Plugins/main/icons/alice-demo-task.png",
        sha256: "a".repeat(64),
        size: 16384,
      },
    });
    const out = validatePluginEntry(valid, "alice-demo-task.json");
    assert.deepEqual(out.icon, valid.icon);

    const noIcon = validatePluginEntry(makeValidCommunityEntry({ icon: null }), "alice-demo-task.json");
    assert.equal("icon" in noIcon, false);

    assert.throws(
      () =>
        validatePluginEntry(
          makeValidCommunityEntry({
            icon: {
              url: "https://example.com/icon.gif",
              sha256: "a".repeat(64),
              size: 1024,
            },
          }),
          "alice-demo-task.json",
        ),
      /\.png \/ \.webp \/ \.svg/,
    );
    assert.throws(
      () =>
        validatePluginEntry(
          makeValidCommunityEntry({
            icon: {
              url: "https://example.com/icon.png",
              sha256: "a".repeat(64),
              size: 256 * 1024 + 1,
            },
          }),
          "alice-demo-task.json",
        ),
      /256 KiB/,
    );
    assert.throws(
      () =>
        validatePluginEntry(
          makeValidCommunityEntry({
            icon: {
              url: "http://example.com/icon.png",
              sha256: "a".repeat(64),
              size: 1024,
            },
          }),
          "alice-demo-task.json",
        ),
      /https:\/\//,
    );
  });

  it("accepts Plan 106 coarse-grained host API scopes in permissions_summary.operations", () => {
    const entry = makeValidCommunityEntry();
    entry.versions[2].permissions_summary.operations = [
      "library:read",
      "library:write",
      "subscriptions:read",
      "subscriptions:write",
      "notify:send",
    ];
    const validated = validatePluginEntry(entry, `${entry.id}.json`);
    const v110 = validated.versions.find((v) => v.version === "1.1.0");
    assert.deepEqual(v110.permissions_summary.operations, [
      "library:read",
      "library:write",
      "notify:send",
      "subscriptions:read",
      "subscriptions:write",
    ]);
  });
});

describe("check-doc-links.mjs", () => {
  it("reports zero broken links in the repository and catches broken anchors/paths", () => {
    const repoResult = checkDocLinks(REPO_ROOT);
    assert.ok(repoResult.fileCount >= 7);
    assert.deepEqual(repoResult.failures, []);

    withTempDir((dir) => {
      writeFileSync(path.join(dir, "a.md"), "# 标题一\n\n[坏文件](./missing.md)\n[坏锚点](#不存在)\n");
      const res = checkDocLinks(dir);
      assert.equal(res.failures.length, 2);
    });
  });
});

