// Audit helper: walks the repository and writes _audit/ALL_CODE.md.
// Read-only for every file it inspects; it only creates/overwrites ALL_CODE.md.
//
// Run from anywhere:  node _audit/merge.js
//
// Exclusions:
//   - generated/dependency folders: node_modules, .git, dist, build, builds,
//     .next, venv, coverage, .vite, .cache, .turbo, out, _audit
//   - lock files
//   - .env* files
//   - key/credential files
//   - binary files (detected by extension and by NUL bytes)
//
// Every included file is wrapped in a fence longer than any backtick run in
// that file, so inner Markdown fences cannot break the output.

import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AUDIT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(AUDIT_DIR, "..");
const OUTPUT = path.join(AUDIT_DIR, "ALL_CODE.md");

// Directory names that are never source and must not be walked into.
const SKIP_DIR_NAMES = new Set([
  "node_modules", ".git", "dist", "build", "builds", ".next", "venv",
  "coverage", ".vite", ".cache", ".turbo", "out", ".output", "_audit",
  "test-files", "docs-private", ".idea", ".vscode"
]);

// Extra path fragments that are caches inside an otherwise useful folder.
const CACHE_DIR_PATTERN = /(^|[/\\])(__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.sass-cache)([/\\]|$)/i;

const SKIP_FILE_NAMES = new Set([
  "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml",
  "bun.lockb", "bun.lock", "deno.lock", "composer.lock", "Gemfile.lock",
  "poetry.lock", "Pipfile.lock", "Cargo.lock", "go.sum",
  ".netrc", ".npmrc", ".pypirc", ".htpasswd", "credentials", "secrets",
  "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"
]);

const KEY_FILE_PATTERN = /\.(pem|key|p12|pfx|jks|keystore|crt|cer|der|asc|gpg|pgp)$/i;
const ENV_FILE_PATTERN = /^\.env(?:\.|$)/i;

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".icns",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".pdf", ".zip", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar",
  ".mp3", ".mp4", ".m4a", ".wav", ".ogg", ".webm", ".mov", ".avi",
  ".exe", ".dll", ".so", ".dylib", ".bin", ".dat", ".class", ".jar",
  ".wasm", ".map", ".sqlite", ".db", ".psd", ".ai", ".sketch"
]);

const TEXT_EXTENSIONS = new Set([
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts",
  ".json", ".jsonc", ".css", ".scss", ".sass", ".less",
  ".html", ".htm", ".xhtml", ".md", ".markdown", ".mdx",
  ".txt", ".yml", ".yaml", ".toml", ".ini", ".cfg", ".conf",
  ".xml", ".svg", ".graphql", ".gql", ".sql", ".sh", ".bash",
  ".ps1", ".bat", ".cmd", ".py", ".rb", ".go", ".rs", ".java",
  ".c", ".h", ".cpp", ".hpp", ".cs", ".php", ".vue", ".svelte",
  ".gitignore", ".gitattributes", ".editorconfig", ".nvmrc", ".node-version"
]);

const TEXT_FILE_NAMES = new Set([
  "Dockerfile", "Containerfile", "Makefile", "Procfile", "CNAME",
  "LICENSE", "LICENSE.txt", "COPYING", "NOTICE", "_headers", "_redirects",
  ".gitignore", ".gitattributes", ".editorconfig", ".nvmrc", ".node-version"
]);

const included = [];
const excluded = [];
const skippedDirs = [];

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function isCandidateFile(name) {
  if (SKIP_FILE_NAMES.has(name)) return { include: false, reason: "lock/credential file name" };
  if (ENV_FILE_PATTERN.test(name)) return { include: false, reason: ".env file" };
  if (KEY_FILE_PATTERN.test(name)) return { include: false, reason: "key/certificate file" };

  const ext = path.extname(name).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) return { include: false, reason: `binary extension ${ext}` };
  if (TEXT_EXTENSIONS.has(ext)) return { include: true };
  if (TEXT_FILE_NAMES.has(name)) return { include: true };
  if (!ext) return { include: true }; // extensionless text files such as _headers
  return { include: true }; // let the NUL-byte check decide for unknown text types
}

function looksBinary(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  for (let index = 0; index < sample.length; index += 1) {
    if (sample[index] === 0) return true;
  }
  return false;
}

function languageFor(relativePath) {
  const lower = relativePath.toLowerCase();
  const name = path.basename(lower);
  const ext = path.extname(lower);
  if (name === "_headers" || name === "_redirects") return "text";
  if (name === "dockerfile" || name === "containerfile") return "dockerfile";
  if (name === "makefile") return "makefile";
  const map = {
    ".js": "js", ".mjs": "js", ".cjs": "js", ".jsx": "jsx",
    ".ts": "ts", ".tsx": "tsx", ".mts": "ts", ".cts": "ts",
    ".json": "json", ".jsonc": "jsonc",
    ".css": "css", ".scss": "scss", ".sass": "sass", ".less": "less",
    ".html": "html", ".htm": "html", ".xhtml": "html",
    ".md": "markdown", ".markdown": "markdown", ".mdx": "mdx",
    ".txt": "text", ".yml": "yaml", ".yaml": "yaml", ".toml": "toml",
    ".ini": "ini", ".cfg": "ini", ".conf": "conf", ".xml": "xml",
    ".svg": "xml", ".graphql": "graphql", ".gql": "graphql",
    ".sql": "sql", ".sh": "bash", ".bash": "bash", ".ps1": "powershell",
    ".bat": "bat", ".cmd": "bat", ".py": "python", ".rb": "ruby",
    ".go": "go", ".rs": "rust", ".java": "java", ".c": "c",
    ".h": "c", ".cpp": "cpp", ".hpp": "cpp", ".cs": "csharp",
    ".php": "php", ".vue": "vue", ".svelte": "svelte",
    ".gitignore": "gitignore", ".gitattributes": "gitattributes"
  };
  return map[ext] ?? "text";
}

function fenceFor(content) {
  let longest = 0;
  for (const match of content.matchAll(/`+/g)) {
    longest = Math.max(longest, match[0].length);
  }
  return "`".repeat(Math.max(3, longest + 1));
}

// Conservative redaction for credential-shaped values. This repository has no
// real secrets; the function exists so the generator stays safe if one is added.
function redactSecrets(text) {
  let output = text;

  output = output.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    "[REDACTED PRIVATE KEY]"
  );

  const tokenPatterns = [
    /\bAKIA[0-9A-Z]{16}\b/g,                       // AWS access key id
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,             // GitHub tokens
    /\bAIza[0-9A-Za-z\-_]{35}\b/g,                 // Google API key
    /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,           // Slack tokens
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g // JWT
  ];
  for (const pattern of tokenPatterns) {
    output = output.replace(pattern, "[REDACTED]");
  }

  output = output.replace(
    /((?:api[_-]?key|apikey|secret|client[_-]?secret|access[_-]?token|auth[_-]?token|refresh[_-]?token|password|passwd|pwd)\s*[:=]\s*)(["'`])([^"'`\r\n]{6,})\2/gi,
    (_match, prefix, quote) => `${prefix}${quote}[REDACTED]${quote}`
  );

  // Password callbacks in file-processing code often receive a literal
  // (including inside a ternary). Redact quoted arguments conservatively.
  output = output.replace(/updatePassword\(([^)]*)\)/g, (_match, args) => {
    const redactedArgs = args.replace(/(["'`])([^"'`\r\n]*)\1/g, (_literal, quote) => `${quote}[REDACTED]${quote}`);
    return `updatePassword(${redactedArgs})`;
  });

  return output;
}

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    const relative = toPosix(path.relative(ROOT, absolute));

    if (entry.isSymbolicLink()) {
      excluded.push({ path: relative, reason: "symbolic link" });
      continue;
    }

    if (entry.isDirectory()) {
      if (SKIP_DIR_NAMES.has(entry.name) || CACHE_DIR_PATTERN.test(absolute)) {
        skippedDirs.push(relative);
        continue;
      }
      await walk(absolute);
      continue;
    }

    if (!entry.isFile()) {
      excluded.push({ path: relative, reason: "not a regular file" });
      continue;
    }

    const candidate = isCandidateFile(entry.name);
    if (!candidate.include) {
      excluded.push({ path: relative, reason: candidate.reason });
      continue;
    }

    let buffer;
    try {
      buffer = await readFile(absolute);
    } catch (error) {
      excluded.push({ path: relative, reason: `unreadable: ${error?.code ?? error?.message ?? "unknown"}` });
      continue;
    }

    if (looksBinary(buffer)) {
      excluded.push({ path: relative, reason: "binary content (NUL byte)" });
      continue;
    }

    const content = redactSecrets(buffer.toString("utf8"));
    included.push({ path: relative, content });
  }
}

async function main() {
  const rootInfo = await stat(ROOT);
  if (!rootInfo.isDirectory()) {
    throw new Error(`Repository root is not a directory: ${ROOT}`);
  }

  await walk(ROOT);

  included.sort((a, b) => a.path.localeCompare(b.path));
  excluded.sort((a, b) => a.path.localeCompare(b.path));
  skippedDirs.sort((a, b) => a.localeCompare(b));

  const lines = [];
  lines.push("# ALL CODE — PDF Celer");
  lines.push("");
  lines.push(`Generated by \`_audit/merge.js\` on ${new Date().toISOString()}.`);
  lines.push("");
  lines.push("This file is generated. Do not edit it by hand; re-run `node _audit/merge.js`.");
  lines.push("");
  lines.push(`- Included files: **${included.length}**`);
  lines.push(`- Excluded candidate files: **${excluded.length}**`);
  lines.push(`- Skipped directories: **${skippedDirs.length}**`);
  lines.push("");
  lines.push("Excluded categories: skipped build/dependency/cache directories, lock files, `.env*`, key/certificate files, binary assets, and unreadable files.");
  lines.push("");

  if (excluded.length) {
    lines.push("## Excluded candidate files");
    lines.push("");
    for (const item of excluded) {
      lines.push(`- \`${item.path}\` — ${item.reason}`);
    }
    lines.push("");
  }

  if (skippedDirs.length) {
    lines.push("## Skipped directories");
    lines.push("");
    for (const directory of skippedDirs) {
      lines.push(`- \`${directory}\``);
    }
    lines.push("");
  }

  lines.push("## Included source and configuration");
  lines.push("");

  for (const file of included) {
    const content = file.content.endsWith("\n") ? file.content : `${file.content}\n`;
    const fence = fenceFor(content);
    const language = languageFor(file.path);

    lines.push(`### \`${file.path}\``);
    lines.push("");
    lines.push(`${fence}${language}`);
    lines.push(content.replace(/\r\n/g, "\n").replace(/\n$/, ""));
    lines.push(fence);
    lines.push("");
  }

  const output = lines.join("\n");
  await writeFile(OUTPUT, output, "utf8");

  console.log(`Wrote ${OUTPUT}`);
  console.log(`Included files: ${included.length}`);
  console.log(`Excluded candidate files: ${excluded.length}`);
  console.log(`Skipped directories: ${skippedDirs.length}`);
  if (excluded.length) {
    console.log("Excluded candidates:");
    for (const item of excluded) console.log(`  - ${item.path} (${item.reason})`);
  }
  if (skippedDirs.length) {
    console.log(`Skipped directories: ${skippedDirs.map((item) => `\`${item}\``).join(", ")}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
