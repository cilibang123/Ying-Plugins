#!/usr/bin/env node
// Scans all Markdown files in the repository and validates every relative file link and heading anchor.
// Zero external dependencies (Node 20+ built-ins only).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const IGNORED_DIRS = new Set([".git", "node_modules", "target", "dist"]);

function listMarkdownFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listMarkdownFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      results.push(full);
    }
  }
  return results.sort();
}

function stripFencedCodeBlocks(markdown) {
  const lines = markdown.split(/\r?\n/);
  const out = [];
  let fence = null;
  for (const line of lines) {
    const trimmed = line.trimStart();
    if (!fence) {
      const open = /^(```+|~~~+)/.exec(trimmed);
      if (open) {
        fence = open[1][0].repeat(open[1].length);
        out.push("");
        continue;
      }
      out.push(line);
    } else {
      const closeRe = new RegExp(`^${fence[0]}{${fence.length},}\\s*$`);
      if (closeRe.test(trimmed)) {
        fence = null;
      }
      out.push("");
    }
  }
  return out.join("\n");
}

function stripInlineCode(line) {
  return line.replace(/`[^`]*`/g, "");
}

function headingTextToSlug(rawHeading) {
  let text = rawHeading.trim();
  // Remove trailing ATX closing hashes
  text = text.replace(/\s+#+\s*$/, "");
  // Unwrap Markdown links [label](url) -> label
  text = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
  // Remove inline code backticks & emphasis markers
  text = text.replace(/[`*_~]/g, "");
  // Strip HTML tags if any
  text = text.replace(/<[^>]+>/g, "");
  text = text.trim().toLowerCase();
  // Keep Unicode letters/numbers (including CJK), spaces, underscores, hyphens
  text = text.replace(/[^\p{L}\p{N}\s_-]/gu, "");
  // Replace spaces with hyphens (GitHub-style: each space -> '-')
  text = text.replace(/ /g, "-");
  return text;
}

export function extractHeadingAnchors(markdown) {
  const stripped = stripFencedCodeBlocks(markdown);
  const anchors = new Set();
  const counts = new Map();

  for (const line of stripped.split(/\r?\n/)) {
    const match = /^#{1,6}\s+(.+)$/.exec(line.trim());
    if (!match) continue;
    const base = headingTextToSlug(match[1]);
    if (!base) continue;
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    const slug = seen === 0 ? base : `${base}-${seen}`;
    anchors.add(slug);
  }
  return anchors;
}

export function checkDocLinks(rootDir = DEFAULT_ROOT) {
  const root = resolve(rootDir);
  const files = listMarkdownFiles(root);
  const anchorCache = new Map();
  const failures = [];
  const linkPattern = /!?\[[^\]]*\]\(([^)]+)\)/g;

  const getAnchors = (filePath) => {
    if (!anchorCache.has(filePath)) {
      anchorCache.set(filePath, extractHeadingAnchors(readFileSync(filePath, "utf8")));
    }
    return anchorCache.get(filePath);
  };

  for (const file of files) {
    const rawContent = readFileSync(file, "utf8");
    const stripped = stripFencedCodeBlocks(rawContent);
    const lines = stripped.split(/\r?\n/);

    for (let idx = 0; idx < lines.length; idx += 1) {
      const cleanLine = stripInlineCode(lines[idx]);
      for (const match of cleanLine.matchAll(linkPattern)) {
        let rawTarget = match[1].trim();
        if (rawTarget.startsWith("<") && rawTarget.endsWith(">")) {
          rawTarget = rawTarget.slice(1, -1).trim();
        } else {
          rawTarget = rawTarget.split(/\s+["']/)[0];
        }
        if (
          !rawTarget ||
          /^(?:https?:|mailto:|tel:|data:)/i.test(rawTarget)
        ) {
          continue;
        }

        const hashIdx = rawTarget.indexOf("#");
        const rawPathPart = hashIdx === -1 ? rawTarget : rawTarget.slice(0, hashIdx);
        const rawAnchorPart = hashIdx === -1 ? "" : rawTarget.slice(hashIdx + 1);
        const relFile = relative(root, file);
        const lineNo = idx + 1;

        if (!rawPathPart) {
          const anchor = decodeURIComponent(rawAnchorPart).toLowerCase();
          if (anchor && !getAnchors(file).has(anchor)) {
            failures.push(`${relFile}:${lineNo} -> ${rawTarget} (当前文档中未找到锚点 #${anchor})`);
          }
          continue;
        }

        const decodedPath = decodeURIComponent(rawPathPart);
        const resolved = resolve(dirname(file), decodedPath);
        if (resolved !== root && !resolved.startsWith(root + sep)) {
          failures.push(`${relFile}:${lineNo} -> ${rawTarget} (路径超出仓库根目录)`);
          continue;
        }
        if (!existsSync(resolved)) {
          failures.push(`${relFile}:${lineNo} -> ${rawTarget} (目标不存在)`);
          continue;
        }
        if (decodedPath.endsWith("/") && !statSync(resolved).isDirectory()) {
          failures.push(`${relFile}:${lineNo} -> ${rawTarget} (期望目录但目标不是目录)`);
          continue;
        }
        if (rawAnchorPart && resolved.endsWith(".md") && statSync(resolved).isFile()) {
          const anchor = decodeURIComponent(rawAnchorPart).toLowerCase();
          if (anchor && !getAnchors(resolved).has(anchor)) {
            failures.push(
              `${relFile}:${lineNo} -> ${rawTarget} (目标文档 ${relative(root, resolved)} 中未找到锚点 #${anchor})`,
            );
          }
        }
      }
    }
  }

  return { fileCount: files.length, failures };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const targetRoot = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_ROOT;
  const { fileCount, failures } = checkDocLinks(targetRoot);
  if (failures.length > 0) {
    console.error(`发现 ${failures.length} 处无效文档链接:`);
    for (const item of failures) {
      console.error(`  - ${item}`);
    }
    process.exit(1);
  }
  console.log(`文档链接检查通过（共扫描 ${fileCount} 个 Markdown 文件，0 断链）。`);
}
