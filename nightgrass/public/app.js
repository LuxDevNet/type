const PRESETS = {
  night: "Fireflies over wet grass",
  pangram: "The quick brown fox jumps over the lazy dog",
  reading: "Night air sits on the pond. Grass ticks against the path and the letters keep their shape.",
  figures: "0123456789  !?&@  (meadow)",
};

const state = {
  revision: -1,
  roots: [],
  recommended: [],
  counts: {},
  items: [],
  total: 0,
  offset: 0,
  current: null,
  detail: null,
  query: "",
  kind: "all",
  tag: "",
  dupes: "",
  shownRoots: null,
  mode: "canvas",
  source: null,
  edit: blankEdit(),
  ai: false,
};

const els = {
  list: document.getElementById("file-list"),
  status: document.getElementById("file-status"),
  folders: document.getElementById("folders"),
  view: document.getElementById("view"),
  player: document.getElementById("player"),
  audio: document.getElementById("audio"),
  doc: document.getElementById("doc"),
  specimen: document.getElementById("specimen"),
  sample: document.getElementById("sample"),
  sheet: document.getElementById("sheet"),
  empty: document.getElementById("empty"),
  note: document.getElementById("note"),
  auto: document.getElementById("auto-tags"),
  user: document.getElementById("user-tags"),
  links: document.getElementById("connections-pane"),
  lead: document.getElementById("tag-lead"),
  more: document.getElementById("more"),
  source: document.getElementById("tag-source"),
  idLead: document.getElementById("id-lead"),
  idList: document.getElementById("id-list"),
  custom: document.getElementById("custom-id"),
};
const viewCtx = els.view.getContext("2d");
const loadedFonts = new Set();
let noteTimer = 0;

function blankEdit() {
  return { bright: 100, contrast: 100, saturate: 100, bake: null };
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Nightgrass could not finish that.");
  return data;
}

function mediaUrl(item, preview) {
  if (item.remoteUrl && item.kind === "image") return item.remoteUrl;
  const base = `/media/${item.id}`;
  return preview || item.ext === "ico" ? `${base}?preview=1` : base;
}

function queryPath(offset) {
  const params = new URLSearchParams();
  params.set("offset", String(offset));
  params.set("limit", "80");
  if (state.kind !== "all") params.set("kind", state.kind);
  if (state.tag) params.set("tag", state.tag);
  if (state.query.trim()) params.set("q", state.query.trim());
  if (state.dupes) params.set("dupes", state.dupes);
  if (state.shownRoots) params.set("roots", state.shownRoots.join(","));
  return `/api/items?${params}`;
}

async function refresh(append) {
  const body = await api("/api/state");
  state.revision = body.revision;
  state.roots = body.roots;
  state.recommended = body.recommended;
  state.counts = body.counts;
  state.ai = body.ai;
  state.scanning = body.scanning && !body.ready;
  const page = await api(queryPath(append ? state.items.length : 0));
  state.total = page.total;
  state.offset = page.offset;
  state.items = append ? state.items.concat(page.items) : page.items;
  if (!append && state.current && !state.items.some((item) => item.id === state.current.id)) {
    const still = page.items.find((item) => item.id === state.current.id);
    if (!still) {
      /* keep the open file even when it falls outside this page */
    }
  }
  renderFolders();
  paintKinds();
  renderList();
  if (!state.current && state.items.length) await focusItem(state.items.find((item) => item.kind === "image") || state.items[0]);
}

function paintKinds() {
  document.querySelectorAll(".kinds [data-kind]").forEach((button) => {
    const key = button.dataset.kind;
    const count = Number(state.counts?.[key] || 0);
    const label = button.dataset.label || button.textContent;
    button.textContent = count > 0 ? `${label}  ${count}` : label;
  });
}

function renderFolders() {
  const openIds = new Set(state.roots.map((root) => root.id));
  const shown = state.shownRoots;
  const recommend = state.recommended.map((folder) => `
    <div class="recommend">
      <button type="button" data-recommend="${esc(folder.id)}" ${folder.open ? "disabled" : ""}>${folder.open ? "Open" : "Add"}</button>
      <strong>${esc(folder.label)}</strong>
      <small>${esc(folder.why)}</small>
    </div>`).join("");
  const selected = state.roots.map((root) => `
    <div class="folder">
      <button type="button" class="name" data-root="${esc(root.id)}" aria-pressed="${shown ? String(shown.includes(root.id)) : "true"}">${esc(root.label)}</button>
      <small>${root.missing ? esc(root.error || "Missing") : `${root.count} files`}</small>
      <button type="button" data-remove="${esc(root.id)}" aria-label="Remove ${esc(root.label)}">Remove</button>
    </div>`).join("");
  els.folders.innerHTML = `
    <p class="fold-label">Recommended</p>
    ${recommend}
    <p class="fold-label">Open</p>
    ${selected || "<p>No folder is open yet.</p>"}
    <form class="path-form" id="path-form">
      <input id="path-input" type="text" placeholder="Paste a folder path" spellcheck="false" aria-label="Folder path">
      <button type="submit">Add</button>
    </form>
    <form class="path-form" id="live-form">
      <input id="live-url" type="url" placeholder="RSS or stream URL" spellcheck="false" aria-label="Feed or stream URL">
      <button type="submit" value="feed">Add feed</button>
      <button type="submit" value="stream">Add stream</button>
    </form>`;
  document.getElementById("path-form").onsubmit = async (event) => {
    event.preventDefault();
    const folder = document.getElementById("path-input").value.trim();
    if (!folder) return;
    await api("/api/roots", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    els.status.textContent = "Reading that folder.";
  };
  document.getElementById("live-form").onsubmit = async (event) => {
    event.preventDefault();
    const url = document.getElementById("live-url").value.trim();
    const mode = event.submitter?.value || "feed";
    await api("/api/live", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, mode }) });
    els.status.textContent = mode === "stream" ? "Opening that stream." : "Reading that feed.";
  };
  void openIds;
}

function renderList() {
  els.list.innerHTML = "";
  state.items.forEach((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "row" + (state.current?.id === item.id ? " current" : "");
    button.dataset.id = item.id;
    const copy = item.dupeCount > 1 || item.twinCount > 1 ? ` · ${Math.max(item.dupeCount, item.twinCount)} copies` : "";
    const thumb = item.kind === "image"
      ? `<img class="thumb" alt="" src="${item.remoteUrl || mediaUrl(item, true)}">`
      : `<span class="mark">${esc(item.ext || item.kind || "?")}</span>`;
    button.innerHTML = `${thumb}<span>${esc(item.name)}<small>${esc(item.folder)}${copy}</small></span>`;
    els.list.appendChild(button);
  });
  const extra = Math.max(0, state.total - state.items.length);
  const count = state.counts.all ?? 0;
  els.status.textContent = state.scanning
    ? "Reading folders."
    : `${state.total} match · ${state.items.length} listed${extra ? ` · ${extra} more` : ""} · ${count} indexed`;
  els.more.hidden = extra === 0;
}

function chip(tag, kind) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = tag;
  button.dataset.tag = tag;
  button.dataset.kind = kind;
  button.setAttribute("aria-pressed", String(state.tag === tag));
  return button;
}

function renderDetail() {
  const item = state.current;
  const detail = state.detail;
  els.auto.innerHTML = "";
  els.user.innerHTML = "";
  els.links.innerHTML = "";
  if (!item || !detail) {
    els.lead.textContent = "Tags show up after a file is selected.";
    els.links.innerHTML = "<p>Connections appear when two files share a theme, structure, palette, folder, or a tag you added.</p>";
    els.idLead.textContent = "Select a file to see its ids.";
    els.idList.innerHTML = "";
    return;
  }
  els.lead.textContent = item.name;
  detail.tags.forEach((tag) => els.auto.appendChild(chip(tag, "auto")));
  [...detail.userTags, ...detail.aiTags.filter((tag) => !detail.userTags.includes(tag) && !detail.tags.includes(tag))].forEach((tag) => {
    els.user.appendChild(chip(tag, detail.userTags.includes(tag) ? "user" : "ai"));
  });
  const links = detail.connections || [];
  els.links.innerHTML = links.length ? "" : "<p>Nothing else in the open folders shares a tag with this file.</p>";
  links.forEach((other) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "link";
    button.dataset.id = other.id;
    button.textContent = `${other.name}  ·  ${other.tags.join(", ")}`;
    els.links.appendChild(button);
  });
  els.idLead.textContent = item.name;
  els.custom.value = detail.customId || "";
  const rows = [
    ["Path id", detail.id],
    ["Content id", detail.contentId],
    ["Custom id", detail.customId || "—"],
    ["Copies", String(detail.dupeCount)],
    ["Same name, other formats", String(detail.twinCount)],
    ["Path", detail.path || ""],
  ];
  els.idList.innerHTML = rows.map(([term, value]) => `<dt>${esc(term)}</dt><dd>${esc(value)}</dd>`).join("");
  if (document.activeElement !== els.note) els.note.value = detail.note || "";
}

function filterString() {
  const edit = state.edit;
  return `brightness(${edit.bright}%) contrast(${edit.contrast}%) saturate(${edit.saturate}%)`;
}

function fitCanvas() {
  const box = document.getElementById("viewport").getBoundingClientRect();
  els.view.width = Math.max(320, Math.floor(box.width));
  els.view.height = Math.max(240, Math.floor(box.height));
}

function showLayer(name) {
  const map = {
    canvas: "view", video: "player", audio: "audio", doc: "doc", specimen: "specimen",
    sheet: "sheet", empty: "empty", card: "card", page: "page", remote: "remote-still",
  };
  const show = map[name] || "empty";
  for (const id of Object.values(map)) document.getElementById(id).hidden = id !== show;
}

function showCard(item) {
  const copy = {
    design: "Design file. Nightgrass keeps the id, tags, and path. Open it in the app that made it.",
    model: "3D file. It stays in the library with its id and tags.",
    container: "Container. Nightgrass lists it and does not unpack it.",
    feed: "Feed item. The link opens the story or the enclosed media.",
    stream: "Playlist. Nightgrass follows it to a file the player can stream.",
  };
  document.getElementById("card-kicker").textContent = item.kind;
  document.getElementById("card-title").textContent = item.name;
  document.getElementById("card-body").textContent = copy[item.kind] || item.rel || "";
  const link = document.getElementById("card-link");
  const href = item.playUrl || item.remoteUrl || "";
  link.hidden = !href || href.startsWith("/media/");
  link.href = href || "#";
  showLayer("card");
}

function paint() {
  const item = state.current;
  if (state.mode === "sheet") {
    showLayer("sheet");
    paintSheet();
    setTools();
    return;
  }
  if (!item) {
    showLayer("empty");
    setTools();
    return;
  }
  if (item.kind === "font" || state.mode === "specimen") {
    showLayer(item.kind === "font" ? "specimen" : "empty");
    if (item.kind === "font") applyFontStyle();
    setTools();
    return;
  }
  if (item.kind === "video" || item.kind === "stream") {
    showLayer("video");
    setTools();
    return;
  }
  if (item.kind === "audio") {
    showLayer("audio");
    setTools();
    return;
  }
  if (item.kind === "note" || (item.kind === "feed" && !item.remoteUrl)) {
    showLayer("doc");
    setTools();
    return;
  }
  if (item.kind === "page") {
    showLayer("page");
    setTools();
    return;
  }
  if (item.kind === "design" || item.kind === "model" || item.kind === "container" || item.kind === "feed") {
    showCard(item);
    setTools();
    return;
  }
  if (item.remoteUrl && item.kind === "image") {
    showLayer("remote");
    document.getElementById("remote-still").src = item.remoteUrl;
    setTools();
    return;
  }
  showLayer("canvas");
  fitCanvas();
  viewCtx.setTransform(1, 0, 0, 1, 0, 0);
  viewCtx.clearRect(0, 0, els.view.width, els.view.height);
  viewCtx.fillStyle = "#04110e";
  viewCtx.fillRect(0, 0, els.view.width, els.view.height);
  const source = state.edit.bake || state.source;
  if (!source) {
    showLayer("empty");
    setTools();
    return;
  }
  viewCtx.filter = filterString();
  const scale = Math.min(els.view.width / source.width, els.view.height / source.height);
  const width = source.width * scale;
  const height = source.height * scale;
  viewCtx.drawImage(source, (els.view.width - width) / 2, (els.view.height - height) / 2, width, height);
  viewCtx.filter = "none";
  setTools();
}

function paintSheet() {
  const images = state.items.filter((item) => item.kind === "image").slice(0, 48);
  els.sheet.innerHTML = images.length ? "" : "<p>No pictures in the current list.</p>";
  images.forEach((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tile";
    button.dataset.id = item.id;
    button.innerHTML = `<img alt="" src="${mediaUrl(item, true)}"><small>${esc(item.name)}</small>`;
    els.sheet.appendChild(button);
  });
}

function applyFontStyle() {
  const size = document.getElementById("font-size").value;
  const track = document.getElementById("track").value;
  const lead = document.getElementById("lead").value;
  els.sample.style.fontSize = `${size}px`;
  els.sample.style.letterSpacing = `${track / 100}em`;
  els.sample.style.lineHeight = `${lead / 100}`;
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("That picture could not be read."));
    image.src = url;
  });
}

async function focusItem(item) {
  if (!item) return;
  state.current = item;
  state.edit = blankEdit();
  state.source = null;
  syncSliders();
  els.player.pause();
  els.audio.pause();
  const detail = await api(`/api/items/${item.id}`);
  state.detail = detail;
  state.current = detail;
  if (detail.kind === "font") {
    state.mode = "specimen";
    selectStage("specimen");
    const family = `ng-${item.id}`;
    if (!loadedFonts.has(item.id)) {
      const face = new FontFace(family, `url(/media/${item.id})`);
      await face.load();
      document.fonts.add(face);
      loadedFonts.add(item.id);
    }
    els.sample.style.fontFamily = `"${family}", sans-serif`;
  } else if (detail.kind === "image" && detail.remoteUrl) {
    state.mode = "canvas";
    selectStage("canvas");
    document.getElementById("remote-still").src = detail.remoteUrl;
  } else if (detail.kind === "image") {
    if (state.mode === "specimen") state.mode = "canvas";
    selectStage(state.mode);
    try {
      state.source = await loadImage(mediaUrl(item, item.ext === "ico"));
    } catch {
      state.source = null;
      els.status.textContent = "That picture could not be painted. Files without a browser-readable image stay in the list.";
    }
  } else if (detail.kind === "video" || detail.kind === "stream") {
    state.mode = "canvas";
    selectStage("canvas");
    els.player.src = detail.playUrl || detail.remoteUrl || mediaUrl(detail);
  } else if (detail.kind === "audio") {
    state.mode = "canvas";
    selectStage("canvas");
    els.audio.src = detail.playUrl || detail.remoteUrl || mediaUrl(detail);
  } else if (detail.kind === "note" || (detail.kind === "feed" && !detail.remoteUrl)) {
    state.mode = "canvas";
    selectStage("canvas");
    const text = detail.remoteUrl ? detail.name : await fetch(mediaUrl(detail)).then((response) => response.text());
    renderNote(text, detail.ext);
  } else if (detail.kind === "page") {
    state.mode = "canvas";
    selectStage("canvas");
    document.getElementById("page").src = mediaUrl(detail);
  } else {
    state.mode = "canvas";
    selectStage("canvas");
  }
  renderList();
  renderDetail();
  paint();
}

function selectStage(mode) {
  state.mode = mode === "specimen" ? "specimen" : mode;
  document.getElementById("tab-canvas").setAttribute("aria-selected", String(mode === "canvas"));
  document.getElementById("tab-sheet").setAttribute("aria-selected", String(mode === "sheet"));
  document.getElementById("tab-specimen").setAttribute("aria-selected", String(mode === "specimen"));
}

function renderNote(text, ext) {
  if (ext !== "md") {
    els.doc.classList.remove("md");
    els.doc.textContent = text;
    return;
  }
  els.doc.classList.add("md");
  const body = esc(text)
    .replace(/^### (.+)$/gm, "<h3>$1</h3>")
    .replace(/^## (.+)$/gm, "<h3>$1</h3>")
    .replace(/^# (.+)$/gm, "<h2>$1</h2>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, label, href) => (
      /^https?:\/\//i.test(href) ? `<a href="${href}" target="_blank" rel="noreferrer">${label}</a>` : match
    ));
  els.doc.innerHTML = body;
}

function setTools() {
  const image = state.current?.kind === "image" && state.mode === "canvas" && Boolean(state.source || state.edit.bake);
  const font = state.current?.kind === "font";
  document.querySelectorAll("#image-tools button, #image-tools input, #formats button[data-format], #quality").forEach((node) => {
    if (node.dataset.format === "dll") node.disabled = true;
    else node.disabled = !image;
  });
  document.getElementById("font-tools").hidden = !font;
  document.getElementById("image-tools").hidden = !image;
  document.getElementById("formats").hidden = !image;
}

function syncSliders() {
  document.getElementById("bright").value = state.edit.bright;
  document.getElementById("contrast").value = state.edit.contrast;
  document.getElementById("saturate").value = state.edit.saturate;
}

function selectSide(name) {
  document.querySelectorAll("#side .tabs button").forEach((button) => {
    button.setAttribute("aria-selected", String(button.dataset.pane === name));
  });
  document.querySelectorAll("#side .pane").forEach((pane) => {
    pane.classList.toggle("show", pane.id === `${name}-pane`);
  });
}

async function outputCanvas() {
  const source = state.edit.bake || state.source;
  if (!source) return null;
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  ctx.filter = filterString();
  ctx.drawImage(source, 0, 0);
  ctx.filter = "none";
  return canvas;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function stem(name) {
  return name.replace(/\.[^.]+$/, "") || "image";
}

async function flatten(canvas) {
  const flat = document.createElement("canvas");
  flat.width = canvas.width;
  flat.height = canvas.height;
  const ctx = flat.getContext("2d");
  ctx.fillStyle = "#071410";
  ctx.fillRect(0, 0, flat.width, flat.height);
  ctx.drawImage(canvas, 0, 0);
  return flat;
}

function encodeBmp(canvas) {
  const width = canvas.width;
  const height = canvas.height;
  const pixels = canvas.getContext("2d").getImageData(0, 0, width, height).data;
  const stride = Math.ceil((width * 3) / 4) * 4;
  const buffer = new ArrayBuffer(54 + stride * height);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  bytes[0] = 0x42;
  bytes[1] = 0x4d;
  view.setUint32(2, buffer.byteLength, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  for (let y = 0; y < height; y++) {
    const row = 54 + y * stride;
    const src = (height - 1 - y) * width;
    for (let x = 0; x < width; x++) {
      const index = (src + x) * 4;
      const offset = row + x * 3;
      bytes[offset] = pixels[index + 2];
      bytes[offset + 1] = pixels[index + 1];
      bytes[offset + 2] = pixels[index];
    }
  }
  return new Blob([buffer], { type: "image/bmp" });
}

async function pngBytes(canvas, size) {
  const tile = document.createElement("canvas");
  tile.width = size;
  tile.height = size;
  tile.getContext("2d").drawImage(canvas, 0, 0, size, size);
  const blob = await new Promise((resolve) => tile.toBlob(resolve, "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

async function encodeIco(canvas) {
  const sizes = [...new Set([32, Math.min(256, Math.max(canvas.width, canvas.height))])];
  const images = [];
  for (const size of sizes) images.push(await pngBytes(canvas, size));
  let offset = 6 + 16 * images.length;
  const parts = [new ArrayBuffer(offset)];
  const dir = new DataView(parts[0]);
  dir.setUint16(2, 1, true);
  dir.setUint16(4, images.length, true);
  images.forEach((bytes, index) => {
    const size = sizes[index] >= 256 ? 0 : sizes[index];
    const at = 6 + index * 16;
    dir.setUint8(at, size);
    dir.setUint8(at + 1, size);
    dir.setUint16(at + 4, 1, true);
    dir.setUint16(at + 6, 32, true);
    dir.setUint32(at + 8, bytes.length, true);
    dir.setUint32(at + 12, offset, true);
    offset += bytes.length;
    parts.push(bytes);
  });
  return new Blob(parts, { type: "image/x-icon" });
}

async function encodeWebm(canvas) {
  const host = document.createElement("canvas");
  host.width = canvas.width;
  host.height = canvas.height;
  host.style.position = "fixed";
  host.style.left = "-4000px";
  document.body.appendChild(host);
  const ctx = host.getContext("2d");
  const snap = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  const stream = host.captureStream(30);
  const track = stream.getVideoTracks()[0];
  const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9") ? "video/webm;codecs=vp9" : "video/webm";
  if (!MediaRecorder.isTypeSupported("video/webm") && !MediaRecorder.isTypeSupported(mime)) {
    host.remove();
    throw new Error("This browser cannot record WebM.");
  }
  const recorder = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported(mime) ? mime : "video/webm" });
  const chunks = [];
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  const done = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.start(200);
  const start = performance.now();
  await new Promise((resolve) => {
    const frame = (now) => {
      const t = Math.min(1, (now - start) / 1600);
      ctx.putImageData(snap, 0, 0);
      ctx.fillStyle = `rgba(255,255,255,${0.12 * Math.sin(t * Math.PI)})`;
      ctx.fillRect(0, 0, host.width, host.height);
      if (track.requestFrame) track.requestFrame();
      if (t < 1) requestAnimationFrame(frame);
      else resolve();
    };
    requestAnimationFrame(frame);
  });
  recorder.stop();
  await done;
  stream.getTracks().forEach((trackItem) => trackItem.stop());
  host.remove();
  return new Blob(chunks, { type: "video/webm" });
}

async function exportAs(format) {
  const canvas = await outputCanvas();
  const item = state.current;
  if (!canvas || !item || item.kind !== "image") return;
  const name = stem(item.name);
  const quality = Number(document.getElementById("quality").value) / 100;
  if (format === "png") canvas.toBlob((blob) => download(blob, `${name}.png`), "image/png");
  else if (format === "jpg" || format === "jpeg") {
    const flat = await flatten(canvas);
    flat.toBlob((blob) => download(blob, `${name}.${format}`), "image/jpeg", quality);
  } else if (format === "webp") canvas.toBlob((blob) => download(blob, `${name}.webp`), "image/webp", quality);
  else if (format === "bmp") download(encodeBmp(await flatten(canvas)), `${name}.bmp`);
  else if (format === "ico") download(await encodeIco(canvas), `${name}.ico`);
  else if (format === "webm") {
    download(await encodeWebm(canvas), `${name}.webm`);
    paint();
  }
}

function bake(draw) {
  const source = state.edit.bake || state.source;
  if (!source) return;
  const canvas = document.createElement("canvas");
  draw(canvas, source);
  state.edit.bake = canvas;
  state.edit.bright = 100;
  state.edit.contrast = 100;
  state.edit.saturate = 100;
  syncSliders();
  paint();
}

function bindSplits() {
  const library = document.getElementById("library");
  const stage = document.getElementById("stage");
  const side = document.getElementById("side");
  document.querySelectorAll(".splitter").forEach((bar) => {
    bar.addEventListener("pointerdown", (event) => {
      if (window.matchMedia("(max-width: 900px)").matches) return;
      bar.setPointerCapture(event.pointerId);
      bar.classList.add("dragging");
      const move = (ev) => {
        const dock = document.getElementById("dock").getBoundingClientRect();
        if (bar.dataset.split === "library") library.style.width = `${Math.min(Math.max(ev.clientX - dock.left, 180), dock.width - 420)}px`;
        else side.style.width = `${Math.min(Math.max(dock.right - ev.clientX, 220), dock.width - 420)}px`;
      };
      bar.addEventListener("pointermove", move);
      bar.addEventListener("pointerup", () => {
        bar.classList.remove("dragging");
        bar.removeEventListener("pointermove", move);
      }, { once: true });
    });
  });
}

document.getElementById("search").oninput = (event) => {
  state.query = event.target.value;
  clearTimeout(document.getElementById("search")._timer);
  document.getElementById("search")._timer = setTimeout(() => refresh(false).catch(showError), 180);
};
document.querySelectorAll(".kinds [data-kind]").forEach((button) => {
  button.onclick = () => {
    state.kind = button.dataset.kind;
    document.querySelectorAll(".kinds [data-kind]").forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
    refresh(false).catch(showError);
  };
});
document.getElementById("dupe-only").onclick = (event) => {
  const on = event.currentTarget.getAttribute("aria-pressed") !== "true";
  event.currentTarget.setAttribute("aria-pressed", String(on));
  if (on) document.getElementById("dupe-hide").setAttribute("aria-pressed", "false");
  state.dupes = on ? "only" : "";
  refresh(false).catch(showError);
};
document.getElementById("dupe-hide").onclick = (event) => {
  const on = event.currentTarget.getAttribute("aria-pressed") !== "true";
  event.currentTarget.setAttribute("aria-pressed", String(on));
  if (on) document.getElementById("dupe-only").setAttribute("aria-pressed", "false");
  state.dupes = on ? "hide" : "";
  refresh(false).catch(showError);
};
document.getElementById("pick-folder").onclick = async () => {
  els.status.textContent = "Waiting for a folder.";
  const body = await api("/api/roots", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pick: true }) });
  if (body.cancelled) els.status.textContent = "Folder choice cancelled.";
};
document.getElementById("open-files").onclick = () => document.getElementById("file-input").click();
document.getElementById("file-input").onchange = async (event) => {
  const form = new FormData();
  [...event.target.files].forEach((file) => form.append("files", file));
  await api("/api/inbox", { method: "POST", body: form });
  event.target.value = "";
  els.status.textContent = "Files are in the inbox.";
};
els.more.onclick = () => refresh(true).catch(showError);
els.folders.onclick = async (event) => {
  const recommend = event.target.dataset?.recommend;
  const remove = event.target.dataset?.remove;
  const root = event.target.dataset?.root;
  if (recommend) {
    await api("/api/roots", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recommend }) });
    els.status.textContent = "Reading that folder.";
  } else if (remove) {
    await api(`/api/roots/${remove}`, { method: "DELETE" });
  } else if (root) {
    const current = new Set(state.shownRoots || state.roots.map((entry) => entry.id));
    if (current.has(root) && current.size === 1) state.shownRoots = null;
    else if (event.shiftKey) {
      if (current.has(root)) current.delete(root);
      else current.add(root);
      state.shownRoots = [...current];
    } else {
      state.shownRoots = state.shownRoots?.length === 1 && state.shownRoots[0] === root ? null : [root];
    }
    await refresh(false);
  }
};
els.list.onclick = (event) => openFrom(event);
els.sheet.onclick = (event) => openFrom(event);
els.links.onclick = (event) => openFrom(event);

function openFrom(event) {
  const row = event.target.closest("[data-id]");
  if (!row) return;
  const item = state.items.find((entry) => entry.id === row.dataset.id);
  if (item) focusItem(item).catch(showError);
  else api(`/api/items/${row.dataset.id}`).then((detail) => focusItem(detail)).catch(showError);
}

document.getElementById("tab-canvas").onclick = () => { selectStage("canvas"); paint(); };
document.getElementById("tab-sheet").onclick = () => { selectStage("sheet"); paint(); };
document.getElementById("tab-specimen").onclick = () => { selectStage("specimen"); paint(); };
document.querySelectorAll("#side .tabs button").forEach((button) => {
  button.onclick = () => selectSide(button.dataset.pane);
});
document.getElementById("tag-form").onsubmit = async (event) => {
  event.preventDefault();
  const input = document.getElementById("tag-input");
  const tag = input.value.trim().toLowerCase();
  if (!tag || !state.current) return;
  state.detail = await api(`/api/items/${state.current.id}?action=tag`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tag }),
  });
  input.value = "";
  renderDetail();
};
document.getElementById("autotag").onclick = async () => {
  if (!state.current) return;
  els.source.textContent = "Tagging…";
  const result = await api(`/api/items/${state.current.id}?action=autotag`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  state.detail = { ...state.detail, ...result.item, connections: state.detail.connections };
  const fresh = await api(`/api/items/${state.current.id}`);
  state.detail = fresh;
  els.source.textContent = result.error ? result.error : result.source === "grok" ? "Tagged with Grok." : "Tagged from the name, folder, and file type.";
  renderDetail();
};
document.getElementById("tags-pane").onclick = async (event) => {
  const tag = event.target.dataset?.tag;
  if (!tag || !state.current) return;
  if (event.target.dataset.kind === "user" && event.shiftKey) {
    state.detail = await api(`/api/items/${state.current.id}?action=tag`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tag, remove: true }),
    });
  }
  state.tag = state.tag === tag ? "" : tag;
  await refresh(false);
  renderDetail();
};
["bright", "contrast", "saturate"].forEach((id) => {
  document.getElementById(id).oninput = (event) => {
    state.edit[id] = Number(event.target.value);
    paint();
  };
});
document.getElementById("rot").onclick = () => bake((canvas, source) => {
  canvas.width = source.height;
  canvas.height = source.width;
  const ctx = canvas.getContext("2d");
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
});
document.getElementById("flip").onclick = () => bake((canvas, source) => {
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  ctx.translate(canvas.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(source, 0, 0);
});
document.getElementById("fit").onclick = () => paint();
document.querySelectorAll("[data-size]").forEach((button) => {
  button.onclick = () => bake((canvas, source) => {
    const size = Number(button.dataset.size);
    canvas.width = size;
    canvas.height = size;
    canvas.getContext("2d").drawImage(source, 0, 0, size, size);
  });
});
document.getElementById("reset").onclick = () => {
  state.edit = blankEdit();
  syncSliders();
  paint();
};
document.getElementById("formats").onclick = (event) => {
  const format = event.target.dataset?.format;
  if (format && format !== "dll") exportAs(format).catch(showError);
};
["font-size", "track", "lead"].forEach((id) => {
  document.getElementById(id).oninput = applyFontStyle;
});
document.querySelectorAll("[data-preset]").forEach((button) => {
  button.onclick = () => { els.sample.value = PRESETS[button.dataset.preset]; };
});
els.note.oninput = () => {
  if (!state.current) return;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    api(`/api/items/${state.current.id}?action=note`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: els.note.value }),
    }).then((detail) => { state.detail = { ...state.detail, ...detail }; }).catch(showError);
  }, 400);
};
document.getElementById("insert-links").onclick = () => {
  if (!state.detail) return;
  const lines = (state.detail.connections || []).map((other) => `- ${other.name}: ${other.tags.join(", ")}`);
  els.note.value = `${els.note.value ? `${els.note.value.replace(/\s*$/, "\n\n")}` : ""}${state.detail.name}\n${lines.join("\n")}\n`;
  els.note.dispatchEvent(new Event("input"));
  selectSide("note");
};
document.getElementById("save-id").onclick = async () => {
  if (!state.current) return;
  state.detail = await api(`/api/items/${state.current.id}?action=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ customId: els.custom.value }),
  });
  renderDetail();
};
document.getElementById("copy-id").onclick = async () => {
  const id = state.detail?.customId || state.detail?.contentId || state.detail?.id;
  if (!id) return;
  await navigator.clipboard.writeText(id);
  els.status.textContent = `Copied ${id}`;
};
document.addEventListener("keydown", (event) => {
  if (event.target === els.list && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
    const rows = [...els.list.querySelectorAll(".row")];
    const index = rows.findIndex((row) => row.dataset.id === state.current?.id);
    const next = rows[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (next) {
      event.preventDefault();
      focusItem(state.items.find((item) => item.id === next.dataset.id)).catch(showError);
    }
  }
});
window.addEventListener("resize", () => { if (state.mode === "canvas") paint(); });

function showError(error) {
  els.status.textContent = error instanceof Error ? error.message : "Nightgrass hit an error.";
}

els.player.onerror = () => {
  if (state.current) els.status.textContent = "This browser cannot decode that video. Nightgrass is still serving the file over HTTP.";
};
bindSplits();
setTools();
paint();
refresh(false).catch(showError);
setInterval(() => {
  fetch("/api/revision").then((response) => response.json()).then((body) => {
    if (body.revision !== state.revision) return refresh(false);
    return null;
  }).catch(() => {});
}, 2000);

window.__nightgrass = {
  state,
  tagMedia(id) {
    return api(`/api/items/${id}?action=autotag`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  },
};
