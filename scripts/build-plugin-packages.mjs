#!/usr/bin/env node

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const PACKAGES = [
  {
    file: "foura-claude-plugin.zip",
    root: "plugins/foura",
    include: [".claude-plugin", ".mcp.json", "skills", "assets", "README.md", "LICENSE"],
  },
  {
    file: "foura-chatgpt-plugin.zip",
    root: "plugins/foura-openai",
    include: ["plugin.json", "mcp.json", "skills", "assets", "LICENSE"],
  },
];

const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

function listFiles(base, entry) {
  const full = join(base, entry);
  if (statSync(full).isDirectory()) {
    return readdirSync(full)
      .sort()
      .flatMap((child) => listFiles(base, join(entry, child)));
  }
  return [entry];
}

export function packageEntries(pkg, root = ROOT) {
  const base = join(root, pkg.root);
  return pkg.include
    .flatMap((entry) => listFiles(base, entry))
    .sort()
    .map((name) => ({ name: name.split(sep).join("/"), data: readFileSync(join(base, name)) }));
}

export function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const compressed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);

    offset += local.length + nameBytes.length + compressed.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

export function buildPackages(outDir, root = ROOT) {
  mkdirSync(outDir, { recursive: true });
  return PACKAGES.map((pkg) => {
    const entries = packageEntries(pkg, root);
    const zip = buildZip(entries);
    const target = join(outDir, pkg.file);
    writeFileSync(target, zip);
    return { file: target, entries: entries.map((entry) => entry.name), bytes: zip.length };
  });
}

const isDirectRun = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isDirectRun) {
  const outDir = resolve(process.argv[2] || join(ROOT, "dist-plugins"));
  for (const built of buildPackages(outDir)) {
    console.log(`${relative(process.cwd(), built.file)} ${built.bytes} bytes, ${built.entries.length} files`);
  }
}
