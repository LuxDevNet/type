import { existsSync, readdirSync, statSync, watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const PORT = Number(process.env.PORT) || 4317;
const APP_DIR = import.meta.dir;
const PUBLIC_DIR = path.join(APP_DIR, "public");
const DATA_DIR = path.join(APP_DIR, "data");
const ROOTS_FILE = path.join(DATA_DIR, "roots.json");
const META_FILE = path.join(DATA_DIR, "meta.json");
const INBOX = path.join(DATA_DIR, "inbox");
const FEEDS_FILE = path.join(DATA_DIR, "feeds.json");
const STREAMS_FILE = path.join(DATA_DIR, "streams.json");
const STREAMS_ROOT = "nightgrass-streams";
const ENV_LIBRARY = process.env.NIGHTGRASS_LIBRARY ?? process.env.NIGHTGRASS_FONTS ?? "";
const ENV_ICONS = process.env.NIGHTGRASS_ICONS ?? "";

const SKIP = new Set(["node_modules", "target", "dist", ".git", "__pycache__", "__MACOSX"]);
const HEAVY = new Set([...SKIP, "appdata", "windows", "program files", "program files (x86)", "library", "applications"]);

function isDir(target: string): boolean {
  try {
    return statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function findNamedFolder(start: string, name: string, depth = 4): string {
  let dir = path.resolve(start);
  for (let level = 0; level <= depth; level++) {
    const direct = path.join(dir, name);
    if (isDir(direct)) return direct;
    if (level === depth) break;
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      return "";
    }
    for (const entry of entries.sort()) {
      const lower = entry.toLowerCase();
      if (lower.startsWith(".") || HEAVY.has(lower)) continue;
      const nested = path.join(dir, entry, name);
      if (isDir(nested)) return nested;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return "";
}

function discoverLibrary(): string {
  if (ENV_LIBRARY && isDir(ENV_LIBRARY)) return path.resolve(ENV_LIBRARY);
  for (const start of [APP_DIR, process.cwd()]) {
    const found = findNamedFolder(start, "unzipped-fonts");
    if (found) return found;
  }
  return findNamedFolder(homedir(), "unzipped-fonts", 3);
}

function discoverIcons(): string {
  if (ENV_ICONS && isDir(ENV_ICONS)) return path.resolve(ENV_ICONS);
  for (const candidate of [path.join(homedir(), "Desktop", "icons"), path.join(homedir(), "Desktop", "Icons")]) {
    if (isDir(candidate)) return candidate;
  }
  return "";
}

const FONTS = discoverLibrary();
const ICONS = discoverIcons();

function nearbyFolder(name: string): string {
  if (!FONTS) return "";
  let dir = path.dirname(FONTS);
  for (let level = 0; level < 4; level++) {
    const candidate = path.join(dir, name);
    if (isDir(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return "";
}
const RANK: Record<string, number> = {
  svg: 80, png: 70, avif: 65, webp: 60, jxl: 62, ico: 55, jpg: 50, jpeg: 50, gif: 40, bmp: 30, tif: 45, tiff: 45,
  woff2: 90, woff: 70, otf: 60, ttf: 50, otc: 40, ttc: 40,
  mp4: 70, m4v: 65, webm: 60, mov: 50, mkv: 40, avi: 30,
  flac: 50, wav: 45, aiff: 40, aif: 40, mp3: 35, m4a: 35, aac: 30, ogg: 30, opus: 30,
  pdf: 20, md: 10, dll: 5,
};
const KIND_OF: Record<string, Kind> = {
  png: "image", jpg: "image", jpeg: "image", webp: "image", gif: "image", bmp: "image", svg: "image", avif: "image",
  ico: "image", tif: "image", tiff: "image", jxl: "image", heic: "image", heif: "image",
  otf: "font", ttf: "font", woff: "font", woff2: "font", otc: "font", ttc: "font",
  webm: "video", mp4: "video", m4v: "video", mov: "video", mkv: "video", avi: "video",
  mp3: "audio", wav: "audio", ogg: "audio", flac: "audio", aac: "audio", m4a: "audio", aiff: "audio", aif: "audio", opus: "audio",
  md: "note", txt: "note", srt: "note", vtt: "note",
  pdf: "page",
  rss: "feed", atom: "feed",
  m3u: "stream", m3u8: "stream",
  dll: "container", zip: "container", "7z": "container", rar: "container",
};
for (const ext of ["psd", "psb", "ai", "indd", "idml", "aep", "prproj", "aepx", "xd", "sketch", "fig", "kra", "xcf", "afdesign", "afphoto", "afpub", "blend", "c4d", "ma", "mb", "spp", "clip", "fla", "swf", "eps", "cdr"]) {
  KIND_OF[ext] = "design";
}
for (const ext of ["obj", "glb", "gltf", "fbx", "stl", "usd", "usdz", "abc", "dae"]) KIND_OF[ext] = "model";
const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  bmp: "image/bmp", svg: "image/svg+xml", avif: "image/avif", ico: "image/x-icon", tif: "image/tiff", tiff: "image/tiff",
  otf: "font/otf", ttf: "font/ttf", woff: "font/woff", woff2: "font/woff2", otc: "font/collection", ttc: "font/collection",
  webm: "video/webm", mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", mkv: "video/x-matroska", avi: "video/x-msvideo",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac", aac: "audio/aac", m4a: "audio/mp4", opus: "audio/opus",
  md: "text/markdown; charset=utf-8", txt: "text/plain; charset=utf-8", srt: "text/plain; charset=utf-8", vtt: "text/vtt; charset=utf-8",
  pdf: "application/pdf", rss: "application/rss+xml; charset=utf-8", atom: "application/atom+xml; charset=utf-8",
  m3u: "application/vnd.apple.mpegurl", m3u8: "application/vnd.apple.mpegurl",
  dll: "application/octet-stream",
};
const GENERIC_TAGS = new Set([
  "png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "ico", "avif",
  "otf", "ttf", "woff", "woff2", "otc", "ttc", "webm", "mp4", "mov", "mp3", "wav", "ogg", "md", "dll",
  "image", "font", "video", "audio", "note", "container",
]);

type Kind = "image" | "font" | "video" | "audio" | "note" | "container" | "design" | "model" | "page" | "feed" | "stream";
type Root = { id: string; path: string; label: string };
type Live = { id: string; url: string; label: string };
type Meta = { userTags: string[]; aiTags: string[]; note: string; customId: string };
type Item = {
  id: string;
  contentId: string;
  customId: string;
  rootId: string;
  name: string;
  ext: string;
  kind: Kind;
  bytes: number;
  rel: string;
  folder: string;
  tags: string[];
  userTags: string[];
  aiTags: string[];
  note: string;
  dupeCount: number;
  twinCount: number;
  keeper: boolean;
  rank: number;
  groupKey: string;
  remoteUrl?: string;
};

type Suggestion = { id: string; label: string; path: string; why: string };

function recommendedList(): Suggestion[] {
  const list: Suggestion[] = [];
  const add = (id: string, label: string, folder: string, why: string) => {
    if (folder && isDir(folder)) list.push({ id, label, path: folder, why });
  };
  add("icons", "Icon desk", ICONS, "Gallery, app icons, and theme packs");
  add("theme-ico", "Theme icons", ICONS ? path.join(ICONS, "theme-ico") : "", "Generated icon families");
  add("fonts", "Ludvig fonts", FONTS, "The font library Nightgrass already reads");
  add("brands", "Brand kits", nearbyFolder("brand-kits"), "Logos and brand stills");
  add("components", "Components", nearbyFolder("components"), "Component pictures");
  add("frames", "Harness frames", nearbyFolder("harness-ui-frames"), "UI frames");
  return list;
}

let roots: Root[] = [];
let feeds: Live[] = [];
let streams: Live[] = [];
let items: Item[] = [];
let files = new Map<string, string>();
let meta = new Map<string, Meta>();
let rootMeta = new Map<string, { missing: boolean; error: string | null }>();
let liveState = new Map<string, { missing: boolean; error: string | null }>();
let revision = 0;
let ready = false;
let scanning = false;
let scanGen = 0;
const watchers = new Map<string, FSWatcher>();
let rescanTimer: ReturnType<typeof setTimeout> | null = null;
let metaTimer: ReturnType<typeof setTimeout> | null = null;

function hashId(value: string): string {
  return new Bun.CryptoHasher("sha1").update(value).digest("hex").slice(0, 16);
}

function extOf(file: string): string {
  const dot = file.lastIndexOf(".");
  return dot >= 0 ? file.slice(dot + 1).toLowerCase() : "";
}

function pretty(value: string): string {
  return value.replace(/[_]+/g, " ").replace(/-/g, " ").replace(/\s+/g, " ").trim();
}

function norm(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function blankMeta(): Meta {
  return { userTags: [], aiTags: [], note: "", customId: "" };
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

async function loadMeta(): Promise<void> {
  try {
    const parsed = JSON.parse(await readFile(META_FILE, "utf8")) as Record<string, Meta>;
    meta = new Map(Object.entries(parsed).map(([key, value]) => [key, {
      userTags: Array.isArray(value?.userTags) ? value.userTags.map(String) : [],
      aiTags: Array.isArray(value?.aiTags) ? value.aiTags.map(String) : [],
      note: typeof value?.note === "string" ? value.note : "",
      customId: typeof value?.customId === "string" ? value.customId : "",
    }]));
  } catch {
    meta = new Map();
  }
}

function saveMetaSoon(): void {
  if (metaTimer) clearTimeout(metaTimer);
  metaTimer = setTimeout(() => {
    metaTimer = null;
    const body: Record<string, Meta> = {};
    for (const [key, value] of meta) body[key] = value;
    void writeFile(META_FILE, JSON.stringify(body, null, 2));
  }, 200);
}

async function loadLive(): Promise<void> {
  feeds = await readLive(FEEDS_FILE);
  streams = await readLive(STREAMS_FILE);
}

async function readLive(file: string): Promise<Live[]> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as Live[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry) => entry && typeof entry.url === "string" && typeof entry.id === "string");
  } catch {
    return [];
  }
}

async function saveLive(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(FEEDS_FILE, JSON.stringify(feeds, null, 2));
  await writeFile(STREAMS_FILE, JSON.stringify(streams, null, 2));
}

function httpUrl(value: string): URL | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url;
  } catch {
    return null;
  }
}

function stripXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .trim();
}

function blockTag(block: string, name: string): string {
  const match = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(block);
  return match ? stripXml(match[1]!) : "";
}

function entriesFromFeed(xml: string, feedUrl: string, label: string, rootId: string): Item[] {
  const chunks = xml.slice(0, 1_500_000).split(/<item\b|<entry\b/i).slice(1, 81);
  return chunks.map((chunk, index) => {
    const title = blockTag(chunk, "title") || `Item ${index + 1}`;
    const href = /<link\b[^>]*href=["']([^"']+)["']/i.exec(chunk)?.[1] ?? "";
    const link = blockTag(chunk, "link") || href;
    const enclosure = /<enclosure\b[^>]*url=["']([^"']+)["']/i.exec(chunk)?.[1] ?? "";
    const type = /<enclosure\b[^>]*type=["']([^"']+)["']/i.exec(chunk)?.[1] ?? "";
    const media = enclosure || link;
    const guid = blockTag(chunk, "guid") || blockTag(chunk, "id") || media || title;
    const id = hashId(`${feedUrl}#${guid}`);
    const record = meta.get(id) ?? blankMeta();
    let kind: Kind = "feed";
    const mediaExt = extOf(media.split("?")[0] ?? "");
    if (type.startsWith("video") || KIND_OF[mediaExt] === "video" || KIND_OF[mediaExt] === "stream") kind = "video";
    else if (type.startsWith("audio") || KIND_OF[mediaExt] === "audio") kind = "audio";
    else if (type.startsWith("image") || KIND_OF[mediaExt] === "image") kind = "image";
    return {
      id,
      contentId: id,
      customId: record.customId,
      rootId,
      name: title,
      ext: mediaExt || "rss",
      kind,
      bytes: 0,
      rel: media,
      folder: label,
      tags: ["feed", kind, `folder:${label.toLowerCase()}`],
      userTags: record.userTags,
      aiTags: record.aiTags,
      note: record.note,
      dupeCount: 1,
      twinCount: 1,
      keeper: true,
      rank: 15,
      groupKey: id,
      remoteUrl: media,
    };
  });
}

function streamItem(stream: Live, rootId: string): Item {
  const ext = extOf(new URL(stream.url).pathname);
  const mapped = KIND_OF[ext];
  const kind: Kind = mapped === "audio" ? "audio" : mapped === "stream" ? "stream" : "video";
  const id = hashId(stream.url.toLowerCase());
  const record = meta.get(id) ?? blankMeta();
  return {
    id,
    contentId: id,
    customId: record.customId,
    rootId,
    name: stream.label,
    ext: ext || "stream",
    kind,
    bytes: 0,
    rel: stream.url,
    folder: "Streams",
    tags: ["stream", kind],
    userTags: record.userTags,
    aiTags: record.aiTags,
    note: record.note,
    dupeCount: 1,
    twinCount: 1,
    keeper: true,
    rank: 20,
    groupKey: id,
    remoteUrl: stream.url,
  };
}

async function liveItems(): Promise<Item[]> {
  const found: Item[] = [];
  for (const feed of feeds) {
    const rootId = hashId(feed.url.toLowerCase());
    try {
      const response = await fetch(feed.url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`Feed returned ${response.status}.`);
      const xml = await response.text();
      found.push(...entriesFromFeed(xml, feed.url, feed.label, rootId));
      liveState.set(rootId, { missing: false, error: null });
    } catch (error) {
      liveState.set(rootId, {
        missing: true,
        error: error instanceof Error ? error.message : "Nightgrass could not read that feed.",
      });
    }
  }
  const streamRoot = hashId(STREAMS_ROOT);
  for (const stream of streams) found.push(streamItem(stream, streamRoot));
  return found;
}

async function loadRoots(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  await mkdir(INBOX, { recursive: true });
  let existed = false;
  try {
    const parsed = JSON.parse(await readFile(ROOTS_FILE, "utf8")) as Root[];
    existed = true;
    if (Array.isArray(parsed)) {
      roots = parsed.filter((root) => root && typeof root.path === "string" && typeof root.id === "string");
    }
  } catch {
    roots = [];
  }
  if (!existed) {
    for (const folder of [ICONS, FONTS].filter(Boolean)) {
      try {
        const info = await stat(folder);
        if (info.isDirectory()) {
          const resolved = await realpath(folder);
          roots.push({ id: hashId(resolved.toLowerCase()), path: resolved, label: path.basename(resolved) || resolved });
        }
      } catch {
        /* a recommended folder can be absent on first run */
      }
    }
    await saveRoots();
  }
}

async function saveRoots(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(ROOTS_FILE, JSON.stringify(roots, null, 2));
}

function scheduleRescan(): void {
  if (rescanTimer) clearTimeout(rescanTimer);
  rescanTimer = setTimeout(() => {
    rescanTimer = null;
    void scanAll();
  }, 500);
}

function bindWatch(root: Root): void {
  watchers.get(root.id)?.close();
  watchers.delete(root.id);
  try {
    const watcher = watch(root.path, { recursive: true }, () => scheduleRescan());
    watcher.on("error", () => {
      watcher.close();
      watchers.delete(root.id);
    });
    watchers.set(root.id, watcher);
  } catch {
    watchers.delete(root.id);
  }
}

function rebindWatchers(): void {
  const live = new Set(roots.map((root) => root.id));
  for (const [id, watcher] of watchers) {
    if (!live.has(id)) {
      watcher.close();
      watchers.delete(id);
    }
  }
  for (const root of roots) {
    if (!watchers.has(root.id)) bindWatch(root);
  }
}

function deriveTags(name: string, ext: string, kind: Kind, rel: string, head = ""): string[] {
  const tags = new Set<string>();
  if (ext) tags.add(ext);
  tags.add(kind);
  const parts = rel.split("/");
  const folder = parts.length > 1 ? parts[parts.length - 2]! : "";
  if (folder) tags.add(`folder:${folder.toLowerCase()}`);
  const stem = name.replace(/\.[^.]+$/, "");
  const match = stem.match(/^([a-z0-9]+)-\d+-([a-z0-9]+)(?:-([a-z0-9]+))?$/i);
  if (match) {
    tags.add(`theme:${match[1]!.toLowerCase()}`);
    tags.add(`structure:${match[2]!.toLowerCase()}`);
    if (match[3]) tags.add(`palette:${match[3].toLowerCase()}`);
  }
  if (ext === "dll") tags.add("container");
  if (ext === "svg") tags.add("vector");
  if (ext === "ico") tags.add("icon-file");
  if (kind === "note" && head.startsWith("---")) {
    const end = head.indexOf("\n---", 3);
    const block = end > 0 ? head.slice(3, end) : "";
    for (const line of block.split("\n")) {
      const cut = line.indexOf(":");
      if (cut < 1) continue;
      const key = line.slice(0, cut).trim().toLowerCase();
      const value = line.slice(cut + 1).trim().toLowerCase();
      if (!value) continue;
      if (key === "theme" || key === "lane") tags.add(`${key}:${value.split(/\s+/)[0]}`);
      if (key === "tags") value.split(/[,\s]+/).filter(Boolean).forEach((tag) => tags.add(tag));
    }
  }
  return [...tags];
}

async function contentKey(abs: string, size: number): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(String(size));
  const file = Bun.file(abs);
  if (size <= 8 * 1024 * 1024) hasher.update(await file.arrayBuffer());
  else {
    hasher.update(await file.slice(0, 65536).arrayBuffer());
    hasher.update(await file.slice(Math.max(0, size - 65536), size).arrayBuffer());
  }
  return hasher.digest("hex").slice(0, 16);
}

async function walk(dir: string, rel: string, visit: (abs: string, rel: string, size: number) => Promise<void>): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name.startsWith("._") || SKIP.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) await walk(abs, next, visit);
    else if (entry.isFile()) {
      const ext = extOf(entry.name);
      let include = Boolean(KIND_OF[ext]);
      if (ext === "xml") {
        const head = await Bun.file(abs).slice(0, 800).text().catch(() => "");
        include = /<(rss|feed)\b/i.test(head);
      }
      if (!include) continue;
      const info = await stat(abs).catch(() => null);
      if (!info || !info.size) continue;
      await visit(abs, next.replaceAll("\\", "/"), info.size);
    }
  }
}

function decorate(found: Item[]): Item[] {
  const byContent = new Map<string, Item[]>();
  const byGroup = new Map<string, Item[]>();
  for (const item of found) {
    const content = byContent.get(item.contentId) ?? [];
    content.push(item);
    byContent.set(item.contentId, content);
    const group = byGroup.get(item.groupKey) ?? [];
    group.push(item);
    byGroup.set(item.groupKey, group);
  }
  const contentBest = new Set<string>();
  const groupBest = new Set<string>();
  for (const group of byContent.values()) {
    group.sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name));
    contentBest.add(group[0]!.id);
  }
  for (const group of byGroup.values()) {
    group.sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name));
    groupBest.add(group[0]!.id);
  }
  for (const item of found) {
    item.dupeCount = byContent.get(item.contentId)?.length ?? 1;
    item.twinCount = byGroup.get(item.groupKey)?.length ?? 1;
    item.keeper = contentBest.has(item.id) && groupBest.has(item.id);
  }
  found.sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));
  return found;
}

async function scanRoot(root: Root): Promise<Item[]> {
  const found: Item[] = [];
  await walk(root.path, "", async (abs, rel, size) => {
    const name = rel.split("/").at(-1) ?? rel;
    const ext = extOf(name);
    const kind = KIND_OF[ext] ?? (ext === "xml" ? "feed" : undefined);
    if (!kind) return;
    const parts = rel.split("/");
    const parent = parts.length >= 2 ? parts[parts.length - 2]! : root.label;
    const stem = name.slice(0, Math.max(0, name.length - ext.length - 1));
    const head = kind === "note" ? await Bun.file(abs).slice(0, 2048).text().catch(() => "") : "";
    const contentId = await contentKey(abs, size);
    const record = meta.get(contentId) ?? blankMeta();
    const item: Item = {
      id: hashId(abs.toLowerCase()),
      contentId,
      customId: record.customId,
      rootId: root.id,
      name,
      ext,
      kind,
      bytes: size,
      rel,
      folder: pretty(parent),
      tags: deriveTags(name, ext, kind, rel, head),
      userTags: record.userTags,
      aiTags: record.aiTags,
      note: record.note,
      dupeCount: 1,
      twinCount: 1,
      keeper: true,
      rank: RANK[ext] ?? 0,
      groupKey: `${root.id}/${norm(parent)}/${norm(stem)}`,
    };
    found.push(item);
    files.set(item.id, abs);
    if (kind === "feed" && size < 2_000_000) {
      const xml = await Bun.file(abs).text().catch(() => "");
      if (xml) found.push(...entriesFromFeed(xml, abs, pretty(parent), root.id));
    }
  });
  return found;
}

async function scanAll(): Promise<void> {
  const gen = ++scanGen;
  scanning = true;
  const next: Item[] = [];
  const nextFiles = new Map<string, string>();
  const nextMeta = new Map<string, { missing: boolean; error: string | null }>();
  const previous = files;
  files = nextFiles;
  for (const root of roots) {
    try {
      const info = await stat(root.path);
      if (!info.isDirectory()) {
        nextMeta.set(root.id, { missing: true, error: "That path is not a folder." });
        continue;
      }
      const scanned = await scanRoot(root);
      if (gen !== scanGen) return;
      next.push(...scanned);
      nextMeta.set(root.id, { missing: false, error: null });
    } catch (error) {
      nextMeta.set(root.id, {
        missing: true,
        error: error instanceof Error ? error.message : "Nightgrass could not read that folder.",
      });
    }
  }
  if (gen !== scanGen) {
    files = previous;
    return;
  }
  next.push(...await liveItems());
  if (gen !== scanGen) {
    files = previous;
    return;
  }
  items = decorate(next);
  rootMeta = nextMeta;
  ready = true;
  scanning = false;
  revision += 1;
  console.log(`Nightgrass indexed ${items.length} files from ${roots.length} folder${roots.length === 1 ? "" : "s"}.`);
}

function counts() {
  const tally: Record<string, number> = {
    all: items.length, image: 0, font: 0, video: 0, audio: 0, note: 0, container: 0,
    design: 0, model: 0, page: 0, feed: 0, stream: 0, copies: 0,
  };
  for (const item of items) {
    tally[item.kind] = (tally[item.kind] ?? 0) + 1;
    if (item.dupeCount > 1 || item.twinCount > 1) tally.copies += 1;
  }
  return tally;
}

function stateBody() {
  return {
    ready,
    scanning,
    revision,
    counts: counts(),
    roots: [
      ...roots.map((root) => ({
        ...root,
        remote: false,
        missing: rootMeta.get(root.id)?.missing ?? false,
        error: rootMeta.get(root.id)?.error ?? null,
        count: items.filter((item) => item.rootId === root.id).length,
      })),
      ...feeds.map((feed) => {
        const id = hashId(feed.url.toLowerCase());
        return {
          id,
          path: feed.url,
          label: feed.label,
          remote: true,
          missing: liveState.get(id)?.missing ?? false,
          error: liveState.get(id)?.error ?? null,
          count: items.filter((item) => item.rootId === id).length,
        };
      }),
      ...(streams.length ? [{
        id: hashId(STREAMS_ROOT),
        path: "",
        label: "Streams",
        remote: true,
        missing: false,
        error: null,
        count: streams.length,
      }] : []),
    ],
    recommended: recommendedList().map((folder) => ({
      ...folder,
      open: roots.some((root) => root.path.toLowerCase() === folder.path.toLowerCase()),
    })),
    ai: Boolean(process.env.XAI_API_KEY || process.env.GROK_API_KEY),
  };
}

function listItem(item: Item) {
  return {
    id: item.id,
    contentId: item.contentId,
    customId: item.customId,
    rootId: item.rootId,
    name: item.name,
    ext: item.ext,
    kind: item.kind,
    bytes: item.bytes,
    rel: item.rel,
    folder: item.folder,
    tags: item.tags,
    userTags: item.userTags,
    aiTags: item.aiTags,
    dupeCount: item.dupeCount,
    twinCount: item.twinCount,
    keeper: item.keeper,
    remoteUrl: item.remoteUrl ?? "",
  };
}

function queryItems(url: URL) {
  let list = items;
  const rootList = url.searchParams.get("roots");
  if (rootList) {
    const allow = new Set(rootList.split(",").filter(Boolean));
    list = list.filter((item) => allow.has(item.rootId));
  }
  const kind = url.searchParams.get("kind");
  if (kind && kind !== "all") list = list.filter((item) => item.kind === kind);
  const tag = url.searchParams.get("tag")?.toLowerCase();
  if (tag) {
    list = list.filter((item) => [...item.tags, ...item.userTags, ...item.aiTags].includes(tag));
  }
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  if (q) {
    list = list.filter((item) => {
      const hay = `${item.name} ${item.folder} ${item.rel} ${item.customId} ${item.contentId} ${item.tags.join(" ")} ${item.userTags.join(" ")} ${item.aiTags.join(" ")}`;
      return hay.toLowerCase().includes(q);
    });
  }
  const dupes = url.searchParams.get("dupes");
  if (dupes === "only") list = list.filter((item) => item.dupeCount > 1 || item.twinCount > 1);
  if (dupes === "hide") list = list.filter((item) => item.keeper);
  const total = list.length;
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 80) || 80));
  return { total, offset, items: list.slice(offset, offset + limit).map(listItem) };
}

function connectionsOf(item: Item) {
  const mine = new Set([...item.tags, ...item.userTags, ...item.aiTags]);
  return items
    .filter((other) => other.id !== item.id)
    .map((other) => ({
      id: other.id,
      name: other.name,
      kind: other.kind,
      tags: [...new Set([...other.tags, ...other.userTags, ...other.aiTags].filter((tag) => mine.has(tag) && !GENERIC_TAGS.has(tag)))],
    }))
    .filter((row) => row.tags.length)
    .sort((a, b) => b.tags.length - a.tags.length || a.name.localeCompare(b.name))
    .slice(0, 24);
}

function applyRecord(item: Item, record: Meta): void {
  item.userTags = record.userTags;
  item.aiTags = record.aiTags;
  item.note = record.note;
  item.customId = record.customId;
}

async function addRoot(folderPath: string): Promise<{ error?: string }> {
  let resolved: string;
  try {
    const info = await stat(folderPath);
    if (!info.isDirectory()) return { error: "That path is not a folder." };
    resolved = await realpath(folderPath);
  } catch {
    return { error: "Nightgrass cannot read that folder." };
  }
  const key = resolved.toLowerCase();
  if (roots.some((root) => root.path.toLowerCase() === key)) return { error: "That folder is already open." };
  if (roots.length >= 24) return { error: "Nightgrass is already watching 24 folders." };
  roots.push({ id: hashId(key), path: resolved, label: path.basename(resolved) || resolved });
  await saveRoots();
  rebindWatchers();
  void scanAll();
  return {};
}

async function pickFolder(): Promise<{ cancelled?: boolean; error?: string; path?: string }> {
  const script = `
Add-Type -AssemblyName System.Windows.Forms | Out-Null
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Choose a media folder'
$dialog.ShowNewFolderButton = $false
$result = $dialog.ShowDialog()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }
`.trim();
  const proc = Bun.spawn(["powershell.exe", "-NoProfile", "-STA", "-Command", script], {
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: false,
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) return { error: stderr.trim() || "The folder window did not open." };
  const selected = stdout.trim();
  if (!selected) return { cancelled: true };
  return { path: selected };
}

function extractIcoPng(data: Uint8Array): Uint8Array | null {
  if (data.length < 6) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint16(2, true) !== 1) return null;
  const count = view.getUint16(4, true);
  let best: Uint8Array | null = null;
  let bestWidth = -1;
  for (let index = 0; index < count; index++) {
    const at = 6 + index * 16;
    if (at + 16 > data.length) break;
    const width = view.getUint8(at) || 256;
    const bytes = view.getUint32(at + 8, true);
    const offset = view.getUint32(at + 12, true);
    if (offset + 8 > data.length || offset + bytes > data.length) continue;
    const png = data[offset] === 137 && data[offset + 1] === 80 && data[offset + 2] === 78 && data[offset + 3] === 71;
    if (png && width >= bestWidth) {
      bestWidth = width;
      best = data.slice(offset, offset + bytes);
    }
  }
  return best;
}

function fileResponse(abs: string, req: Request): Response {
  const ext = extOf(abs);
  const file = Bun.file(abs);
  const size = file.size;
  const headers: Record<string, string> = {
    "Content-Type": MIME[ext] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
  };
  const range = req.headers.get("range");
  if (!range) {
    headers["Content-Length"] = String(size);
    return new Response(file, { headers });
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!match || (match[1] === "" && match[2] === "")) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  let start = 0;
  let end = size - 1;
  if (match[1] === "") start = Math.max(0, size - Number(match[2]));
  else {
    start = Number(match[1]);
    if (match[2] !== "") end = Number(match[2]);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || start > end) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  end = Math.min(end, size - 1);
  headers["Content-Length"] = String(end - start + 1);
  headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  return new Response(file.slice(start, end + 1), { status: 206, headers });
}

async function mediaResponse(abs: string, req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.searchParams.get("preview") === "1" && extOf(abs) === "ico") {
    const data = new Uint8Array(await Bun.file(abs).arrayBuffer());
    const png = extractIcoPng(data);
    if (png) {
      return new Response(png, { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" } });
    }
  }
  return fileResponse(abs, req);
}

function localTags(item: Item): string[] {
  const extra = new Set<string>(item.tags);
  if (item.kind === "image" && item.bytes < 200_000) extra.add("mark");
  const stem = item.name.replace(/\.[^.]+$/, "");
  for (const word of stem.split(/[^a-z0-9]+/i)) {
    const token = word.toLowerCase();
    if (token.length < 4 || token.length > 18) continue;
    if (["with", "from", "this", "that", "icon", "file"].includes(token)) continue;
    extra.add(token);
  }
  return [...extra].filter((tag) => !item.tags.includes(tag) || tag.startsWith("theme:") || tag.startsWith("structure:") || tag.startsWith("palette:"));
}

async function grokTags(item: Item): Promise<string[]> {
  const key = process.env.XAI_API_KEY || process.env.GROK_API_KEY || "";
  if (!key) return [];
  const model = process.env.NIGHTGRASS_MODEL || "grok-3-mini";
  const response = await fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [{
        role: "user",
        content: `Return only a JSON array of up to 8 short lowercase tags for this media file.\nname: ${item.name}\nfolder: ${item.folder}\nkind: ${item.kind}\npath: ${item.rel}\nknown: ${item.tags.join(", ")}`,
      }],
    }),
  });
  if (!response.ok) throw new Error(`Tag model returned ${response.status}.`);
  const body = await response.json() as { choices?: { message?: { content?: string } }[] };
  const text = body.choices?.[0]?.message?.content ?? "[]";
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end < start) return [];
  const parsed = JSON.parse(text.slice(start, end + 1)) as unknown[];
  return parsed.map((tag) => String(tag).trim().toLowerCase()).filter((tag) => tag.length > 1 && tag.length < 32).slice(0, 8);
}

async function resolvePlayUrl(item: Item): Promise<string> {
  if (item.kind === "video" || item.kind === "audio") return item.remoteUrl || "";
  if (item.kind !== "stream") return "";
  const abs = files.get(item.id);
  let text = "";
  let base = item.remoteUrl || "";
  try {
    if (abs) {
      text = await Bun.file(abs).slice(0, 200_000).text();
      base = pathToFileURL(abs).href;
    } else if (item.remoteUrl) {
      text = await fetch(item.remoteUrl, { signal: AbortSignal.timeout(8000) }).then((response) => response.text());
      base = item.remoteUrl;
    }
  } catch {
    return item.remoteUrl || "";
  }
  let current = text.split(/\r?\n/).map((line) => line.trim()).find((line) => line && !line.startsWith("#")) ?? "";
  let currentBase = base;
  for (let hop = 0; hop < 3 && current; hop++) {
    const absolute = /^https?:\/\//i.test(current) ? current : new URL(current, currentBase).href;
    if (!/\.m3u8?(\?|$)/i.test(absolute)) {
      if (abs && !/^https?:\/\//i.test(current)) {
        const target = path.resolve(path.dirname(abs), current.split("?")[0]!.replaceAll("/", path.sep));
        for (const [id, file] of files) {
          if (path.resolve(file).toLowerCase() === target.toLowerCase()) return `/media/${id}`;
        }
      }
      return absolute;
    }
    if (!absolute.startsWith("http")) return absolute;
    const nested = await fetch(absolute, { signal: AbortSignal.timeout(8000) }).then((response) => response.text()).catch(() => "");
    const next = nested.split(/\r?\n/).map((line) => line.trim()).find((line) => line && !line.startsWith("#"));
    if (!next) return absolute;
    current = next;
    currentBase = absolute;
  }
  return item.remoteUrl || "";
}

async function removeLive(id: string): Promise<boolean> {
  const feedBefore = feeds.length;
  feeds = feeds.filter((feed) => hashId(feed.url.toLowerCase()) !== id);
  if (feeds.length !== feedBefore) {
    await saveLive();
    return true;
  }
  if (id === hashId(STREAMS_ROOT)) {
    if (!streams.length) return false;
    streams = [];
    await saveLive();
    return true;
  }
  const streamBefore = streams.length;
  streams = streams.filter((stream) => hashId(stream.url.toLowerCase()) !== id);
  if (streams.length !== streamBefore) {
    await saveLive();
    return true;
  }
  return false;
}

async function tagMedia(item: Item): Promise<{ tags: string[]; source: string; error?: string }> {
  const tags = new Set(localTags(item));
  let source = "name";
  let error: string | undefined;
  try {
    for (const tag of await grokTags(item)) tags.add(tag);
    if (process.env.XAI_API_KEY || process.env.GROK_API_KEY) source = "grok";
  } catch (caught) {
    error = caught instanceof Error ? caught.message : "The tag model did not answer.";
  }
  const record = meta.get(item.contentId) ?? blankMeta();
  record.aiTags = [...tags];
  meta.set(item.contentId, record);
  for (const other of items) if (other.contentId === item.contentId) applyRecord(other, record);
  saveMetaSoon();
  return { tags: [...tags], source, error };
}

function ensureRecord(item: Item): Meta {
  const record = meta.get(item.contentId) ?? blankMeta();
  meta.set(item.contentId, record);
  return record;
}

async function publicFile(urlPath: string): Promise<Response | null> {
  const rel = urlPath === "/" ? "index.html" : decodeURIComponent(urlPath).replace(/^\/+/, "");
  if (rel.includes("..")) return null;
  const abs = path.resolve(PUBLIC_DIR, rel);
  if (!abs.startsWith(PUBLIC_DIR)) return null;
  const file = Bun.file(abs);
  if (!(await file.exists())) return null;
  return new Response(file);
}

await loadMeta();
await loadLive();
await loadRoots();
rebindWatchers();
void scanAll();

Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/api/state" && req.method === "GET") return json(stateBody());
      if (url.pathname === "/api/revision" && req.method === "GET") return json({ revision, ready, scanning });
      if (url.pathname === "/api/items" && req.method === "GET") return json(queryItems(url));
      const itemMatch = url.pathname.match(/^\/api\/items\/([a-f0-9]{8,64})$/);
      if (itemMatch && req.method === "GET") {
        const item = items.find((entry) => entry.id === itemMatch[1] || entry.contentId === itemMatch[1] || entry.customId === itemMatch[1]);
        if (!item) return json({ error: "That file is not in an open folder." }, 404);
        const abs = files.get(item.id) ?? "";
        const playUrl = await resolvePlayUrl(item);
        return json({ ...listItem(item), note: item.note, path: abs || item.remoteUrl || "", playUrl, connections: connectionsOf(item) });
      }
      if (itemMatch && req.method === "POST") {
        const item = items.find((entry) => entry.id === itemMatch[1]);
        if (!item) return json({ error: "That file is not in an open folder." }, 404);
        const action = url.searchParams.get("action");
        const body = await req.json().catch(() => ({})) as { tag?: string; note?: string; customId?: string; remove?: boolean };
        const record = ensureRecord(item);
        if (action === "tag") {
          const tag = (body.tag ?? "").trim().toLowerCase();
          if (!tag || tag.length > 40) return json({ error: "Use a short tag." }, 400);
          record.userTags = body.remove ? record.userTags.filter((entry) => entry !== tag) : [...new Set([...record.userTags, tag])];
        } else if (action === "note") {
          record.note = String(body.note ?? "").slice(0, 20000);
        } else if (action === "id") {
          const customId = String(body.customId ?? "").trim().toLowerCase();
          if (customId && !/^[a-z0-9][a-z0-9-]{0,40}$/.test(customId)) {
            return json({ error: "Ids use letters, numbers, and hyphens." }, 400);
          }
          if (customId && [...meta.entries()].some(([key, value]) => key !== item.contentId && value.customId === customId)) {
            return json({ error: "That id is already used." }, 400);
          }
          record.customId = customId;
        } else if (action === "autotag") {
          const tagged = await tagMedia(item);
          return json({ ...tagged, item: { ...listItem(item), note: item.note, path: files.get(item.id) ?? "" } });
        } else {
          return json({ error: "Unknown edit." }, 400);
        }
        for (const other of items) if (other.contentId === item.contentId) applyRecord(other, record);
        saveMetaSoon();
        return json({ ...listItem(item), note: item.note, path: files.get(item.id) ?? "", connections: connectionsOf(item) });
      }
      const mediaMatch = url.pathname.match(/^\/media\/([a-f0-9]{8,64})$/);
      if (mediaMatch && req.method === "GET") {
        const abs = files.get(mediaMatch[1]!);
        if (!abs) return json({ error: "That file is not in an open folder." }, 404);
        return mediaResponse(abs, req);
      }
      if (url.pathname === "/api/roots" && req.method === "POST") {
        const body = await req.json().catch(() => ({})) as { path?: string; pick?: boolean; recommend?: string };
        let folder = body.path;
        if (body.pick) {
          const picked = await pickFolder();
          if (picked.cancelled) return json({ cancelled: true, ...stateBody() });
          if (picked.error || !picked.path) return json({ error: picked.error ?? "The folder window did not open." }, 400);
          folder = picked.path;
        } else if (body.recommend) {
          folder = recommendedList().find((entry) => entry.id === body.recommend)?.path;
        }
        if (!folder) return json({ error: "Send a folder path." }, 400);
        const added = await addRoot(folder);
        if (added.error) return json({ error: added.error, ...stateBody() }, 400);
        return json(stateBody());
      }
      const rootMatch = url.pathname.match(/^\/api\/roots\/([a-f0-9]{8,64})$/);
      if (rootMatch && req.method === "DELETE") {
        if (await removeLive(rootMatch[1]!)) {
          void scanAll();
          return json(stateBody());
        }
        const before = roots.length;
        roots = roots.filter((root) => root.id !== rootMatch[1]);
        if (roots.length === before) return json({ error: "That folder is not open." }, 404);
        watchers.get(rootMatch[1]!)?.close();
        watchers.delete(rootMatch[1]!);
        await saveRoots();
        void scanAll();
        return json(stateBody());
      }
      if (url.pathname === "/api/live" && req.method === "POST") {
        const body = await req.json().catch(() => ({})) as { url?: string; mode?: string };
        const live = httpUrl(body.url ?? "");
        if (!live) return json({ error: "Use an http or https URL." }, 400);
        const mode = body.mode === "stream" ? "stream" : "feed";
        const list = mode === "stream" ? streams : feeds;
        if (list.some((entry) => entry.url.toLowerCase() === live.href.toLowerCase())) {
          return json({ error: "That address is already open." }, 400);
        }
        const label = mode === "stream" ? (live.pathname.split("/").filter(Boolean).at(-1) || live.hostname) : live.hostname;
        list.push({ id: hashId(live.href.toLowerCase()), url: live.href, label });
        await saveLive();
        void scanAll();
        return json(stateBody());
      }
      if (url.pathname === "/api/inbox" && req.method === "POST") {
        const form = await req.formData();
        const uploads = form.getAll("files").filter((entry): entry is File => entry instanceof File);
        if (!uploads.length) return json({ error: "Choose at least one file." }, 400);
        await mkdir(INBOX, { recursive: true });
        let wrote = 0;
        for (const upload of uploads.slice(0, 40)) {
          const ext = extOf(upload.name);
          const kind = KIND_OF[ext];
          const cap = kind === "video" || kind === "audio" ? 200 * 1024 * 1024 : 20 * 1024 * 1024;
          if (!kind || upload.size > cap) continue;
          const base = path.basename(upload.name).replace(/[^\w.\- ()]+/g, "_").slice(0, 120);
          const dest = path.join(INBOX, `${hashId(upload.name + upload.size + Date.now()).slice(0, 6)}-${base}`);
          await Bun.write(dest, upload);
          wrote += 1;
        }
        if (!wrote) return json({ error: "None of those files are media Nightgrass can keep." }, 400);
        const inboxResolved = await realpath(INBOX);
        if (!roots.some((root) => root.path.toLowerCase() === inboxResolved.toLowerCase())) {
          roots.push({ id: hashId(inboxResolved.toLowerCase()), path: inboxResolved, label: "Inbox" });
          await saveRoots();
          rebindWatchers();
        }
        void scanAll();
        return json({ wrote, ...stateBody() });
      }
      if (req.method === "GET") {
        const page = await publicFile(url.pathname);
        if (page) return page;
      }
      return new Response("Not found", { status: 404 });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Nightgrass hit an error.";
      return json({ error: message }, 500);
    }
  },
});

console.log(`Nightgrass is at http://127.0.0.1:${PORT}`);
