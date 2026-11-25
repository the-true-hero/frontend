const $ = (sel) => document.querySelector(sel);

const statusBanner = $("#status-banner"),
  statusProgress = $("#status-progress"),
  statusEl = $("#status"),
  statusElapsed = $("#status-elapsed"),
  resultsSection = $("#results-section"),
  resultsSummary = $("#results-summary"),
  resultsGrid = $("#results"),
  addedSection = $("#added-section"),
  addedList = $("#added-list"),
  statsFooter = $("#stats"),
  topStatsDot = $("#top-stats-dot"),
  topStatsText = $("#top-stats-text"),
  metricTime = $("#metric-time"),
  featureInstanceSummary = $("#feature-instance-summary"),
  featureHosts = $("#feature-hosts"),
  pasteIndicator = $("#paste-indicator"),
  pasteTargetName = $("#paste-target-name"),
  lightbox = $("#lightbox"),
  lightboxImg = $("#lightbox-img"),
  lightboxCaption = $("#lightbox-caption"),
  lightboxRaw = $("#lightbox-raw");

const EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff"]);
const MIME_EXT = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
};

let activeMode = "search";
let searchEntry = null; // { file, url, source, dims }
let addEntries = []; // [{ file, url, source }]
let pasteSeq = 0;
let isBusy = false;
let metricsUpdatedAt = "";
let elapsedTimer = null;

/* Mode & Paste Target Switching */
function setMode(mode) {
  activeMode = mode === "add" ? "add" : "search";
  const isSearch = activeMode === "search";
  $("#tab-search").setAttribute("aria-selected", String(isSearch));
  $("#tab-add").setAttribute("aria-selected", String(!isSearch));
  $("#search").hidden = !isSearch;
  $("#add").hidden = isSearch;
  pasteTargetName.textContent = isSearch ? "搜索查询" : "添加入库";
}

for (const tab of document.querySelectorAll("[data-mode]")) {
  tab.addEventListener("click", () => setMode(tab.dataset.mode));
}
pasteIndicator.addEventListener("click", () => {
  setMode(activeMode === "search" ? "add" : "search");
  flashPasteIndicator();
});

function flashPasteIndicator() {
  pasteIndicator.classList.remove("flashed");
  void pasteIndicator.offsetWidth;
  pasteIndicator.classList.add("flashed");
  setTimeout(() => pasteIndicator.classList.remove("flashed"), 550);
}

/* Formatting Helpers */
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 ** 2).toFixed(2)} MiB`;
}

function mib(bytes) {
  return (
    (Number(bytes) / 1024 ** 2).toLocaleString(undefined, {
      maximumFractionDigits: 0,
    }) + " MiB"
  );
}

function percent(value) {
  return value == null ? "—" : `${value}%`;
}

function formatDuration(sec) {
  if (sec == null) return "—";
  return sec < 1 ? `${(sec * 1000).toFixed(0)} ms` : `${sec.toFixed(2)} s`;
}

function shortId(id) {
  if (!id || id.length <= 18) return id || "—";
  return `${id.slice(0, 10)}…${id.slice(-8)}`;
}

function extractError(payload, fallback) {
  if (!payload) return fallback;
  if (typeof payload.error === "string" && payload.error) return payload.error;
  if (typeof payload.detail === "string" && payload.detail) return payload.detail;
  if (Array.isArray(payload.detail) && payload.detail.length) {
    return payload.detail.map((x) => x.msg || JSON.stringify(x)).join("；");
  }
  return fallback;
}

function showStatus(text, kind = "info") {
  statusBanner.hidden = false;
  statusBanner.classList.toggle("error", kind === "error");
  statusBanner.classList.toggle("ok", kind === "ok");
  statusProgress.hidden = kind !== "busy";
  statusEl.textContent = text;
  if (kind !== "busy") {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
    statusElapsed.textContent = "";
  }
}

function startBusyTimer() {
  clearInterval(elapsedTimer);
  const started = performance.now();
  statusElapsed.textContent = "0.0 s";
  elapsedTimer = setInterval(() => {
    statusElapsed.textContent = `${((performance.now() - started) / 1000).toFixed(1)} s`;
  }, 100);
}

function openLightbox(src, caption, rawHref = "") {
  lightboxImg.src = src;
  lightboxCaption.textContent = caption;
  if (rawHref) {
    lightboxRaw.href = rawHref;
    lightboxRaw.hidden = false;
  } else {
    lightboxRaw.hidden = true;
  }
  lightbox.showModal();
}

$("#lightbox-close").addEventListener("click", () => lightbox.close());
lightbox.addEventListener("click", (e) => {
  if (e.target === lightbox) lightbox.close();
});

function makeCopyButton(text) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-btn";
  btn.textContent = "复制 ID";
  btn.addEventListener("click", async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = "已复制";
      setTimeout(() => (btn.textContent = "复制 ID"), 1400);
    } catch {
      btn.textContent = "失败";
      setTimeout(() => (btn.textContent = "复制 ID"), 1400);
    }
  });
  return btn;
}

/* Image Validation */
function normalizeImageFile(file) {
  if (!file) return null;
  const lower = (file.name || "").toLowerCase();
  const dot = lower.lastIndexOf(".");
  const ext = dot >= 0 ? lower.slice(dot) : "";
  if (EXTENSIONS.has(ext)) return file;
  if (file.type && file.type.startsWith("image/")) {
    const mapped = MIME_EXT[file.type] || "png";
    const base = dot > 0 ? file.name.slice(0, dot) : file.name || "image";
    return new File([file], `${base}.${mapped}`, { type: file.type });
  }
  return null;
}

/* Search Staging */
function clearSearchFile() {
  if (searchEntry) {
    URL.revokeObjectURL(searchEntry.url);
    searchEntry = null;
  }
  $("#search-file").value = "";
  $("#search-empty").hidden = false;
  $("#search-staged").hidden = true;
  $("#search-staged").replaceChildren();
  $("#search-drop").classList.add("is-empty");
  $("#search-submit").disabled = true;
}

function setSearchFile(rawFile, source = "本地选择") {
  const file = normalizeImageFile(rawFile);
  if (!file) {
    showStatus("不支持的图片格式，请提供 JPG、PNG、WebP、GIF、BMP 或 TIFF 图片", "error");
    return;
  }
  if (searchEntry) URL.revokeObjectURL(searchEntry.url);
  const url = URL.createObjectURL(file);
  searchEntry = { file, url, source };

  const transfer = new DataTransfer();
  transfer.items.add(file);
  $("#search-file").files = transfer.files;

  $("#search-empty").hidden = true;
  const container = $("#search-staged");
  container.hidden = false;
  $("#search-drop").classList.remove("is-empty");

  const thumbWrap = document.createElement("div");
  thumbWrap.className = "staged-thumb-wrap";
  thumbWrap.title = "点击放大查看";
  const img = document.createElement("img");
  img.src = url;
  img.alt = "所选查询图片预览";
  thumbWrap.append(img);
  thumbWrap.addEventListener("click", (e) => {
    e.stopPropagation();
    openLightbox(url, file.name);
  });

  const meta = document.createElement("div");
  meta.className = "staged-meta";
  const name = document.createElement("div");
  name.className = "staged-name";
  name.textContent = file.name;

  const chips = document.createElement("div");
  chips.className = "chip-row";
  const srcChip = document.createElement("span");
  srcChip.className = "chip accent";
  srcChip.textContent = source;
  const sizeChip = document.createElement("span");
  sizeChip.className = "chip mono";
  sizeChip.textContent = formatBytes(file.size);
  const dimChip = document.createElement("span");
  dimChip.className = "chip mono";
  dimChip.hidden = true;
  img.addEventListener("load", () => {
    if (img.naturalWidth && img.naturalHeight) {
      dimChip.textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
      dimChip.hidden = false;
    }
  });
  chips.append(srcChip, sizeChip, dimChip);

  const actions = document.createElement("div");
  actions.className = "chip-row";
  const changeBtn = document.createElement("button");
  changeBtn.type = "button";
  changeBtn.className = "btn btn-outlined";
  changeBtn.textContent = "更换图片";
  changeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    $("#search-file").click();
  });
  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "btn btn-text";
  removeBtn.textContent = "移除";
  removeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    clearSearchFile();
  });
  actions.append(changeBtn, removeBtn);

  meta.append(name, chips, actions);
  container.replaceChildren(thumbWrap, meta);
  $("#search-submit").disabled = isBusy;
}

/* Add / Batch Staging */
function renderAddStaged() {
  const empty = $("#add-empty"),
    staged = $("#add-staged"),
    drop = $("#add-drop"),
    hint = $("#add-hint"),
    submitBtn = $("#add-submit"),
    submitLabel = $("#add-submit-label");

  if (!addEntries.length) {
    empty.hidden = false;
    staged.hidden = true;
    staged.replaceChildren();
    drop.classList.add("is-empty");
    hint.textContent = "未选择图片 · 支持自动去重与特征复用";
    submitLabel.textContent = "加入图库";
    submitBtn.disabled = true;
    return;
  }

  empty.hidden = true;
  staged.hidden = false;
  drop.classList.remove("is-empty");

  const totalBytes = addEntries.reduce((acc, x) => acc + x.file.size, 0);
  hint.textContent =
    addEntries.length === 1
      ? `单张入库 · ${formatBytes(totalBytes)}`
      : `批量入库 · ${addEntries.length} 张图片（共 ${formatBytes(totalBytes)}）`;
  submitLabel.textContent =
    addEntries.length === 1 ? "加入图库" : `批量入库 (${addEntries.length})`;
  submitBtn.disabled = isBusy;

  const head = document.createElement("div");
  head.className = "staged-batch-head";
  const countLabel = document.createElement("span");
  countLabel.className = "chip accent num";
  countLabel.textContent = `已准备 ${addEntries.length} / 128 张`;

  const btns = document.createElement("div");
  btns.className = "chip-row";
  const moreBtn = document.createElement("button");
  moreBtn.type = "button";
  moreBtn.className = "btn btn-outlined";
  moreBtn.textContent = "继续添加";
  moreBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    $("#add-file").click();
  });
  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "btn btn-text";
  clearBtn.textContent = "清空列表";
  clearBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    clearAddFiles();
  });
  btns.append(moreBtn, clearBtn);
  head.append(countLabel, btns);

  const grid = document.createElement("div");
  grid.className = "staged-batch-grid";
  addEntries.forEach((entry, idx) => {
    const item = document.createElement("div");
    item.className = "batch-item";
    const img = document.createElement("img");
    img.src = entry.url;
    img.alt = entry.file.name;
    img.addEventListener("click", (e) => {
      e.stopPropagation();
      openLightbox(entry.url, entry.file.name);
    });

    const info = document.createElement("div");
    info.className = "batch-item-info";
    const name = document.createElement("div");
    name.className = "batch-item-name";
    name.title = entry.file.name;
    name.textContent = entry.file.name;
    const size = document.createElement("div");
    size.className = "batch-item-size mono";
    size.textContent = `${formatBytes(entry.file.size)} · ${entry.source}`;
    info.append(name, size);

    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon-remove";
    del.title = "移除此图片";
    del.textContent = "✕";
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      URL.revokeObjectURL(entry.url);
      addEntries.splice(idx, 1);
      renderAddStaged();
    });

    item.append(img, info, del);
    grid.append(item);
  });

  staged.replaceChildren(head, grid);
}

function clearAddFiles() {
  for (const entry of addEntries) URL.revokeObjectURL(entry.url);
  addEntries = [];
  $("#add-file").value = "";
  renderAddStaged();
}

function appendAddFiles(rawFiles, source = "本地选择") {
  const valid = [];
  for (const raw of rawFiles) {
    const f = normalizeImageFile(raw);
    if (f) valid.push(f);
  }
  if (!valid.length) {
    showStatus("未识别到受支持的图片文件", "error");
    return;
  }
  const remaining = 128 - addEntries.length;
  if (remaining <= 0) {
    showStatus("单批最多支持 128 张图片，请先提交当前列表", "error");
    return;
  }
  const slice = valid.slice(0, remaining);
  for (const file of slice) {
    addEntries.push({ file, url: URL.createObjectURL(file), source });
  }
  if (valid.length > slice.length) {
    showStatus(`已截取前 ${slice.length} 张图片（单批上限 128 张）`, "info");
  }
  renderAddStaged();
}

/* Dropzone & File Input Bindings */
function bindDropzone(dropEl, inputEl, onFiles, emptyCheck) {
  dropEl.addEventListener("click", () => {
    if (emptyCheck()) inputEl.click();
  });
  dropEl.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && emptyCheck()) {
      e.preventDefault();
      inputEl.click();
    }
  });
  for (const evt of ["dragenter", "dragover"]) {
    dropEl.addEventListener(evt, (e) => {
      e.preventDefault();
      dropEl.classList.add("dragover");
    });
  }
  for (const evt of ["dragleave", "drop"]) {
    dropEl.addEventListener(evt, (e) => {
      e.preventDefault();
      dropEl.classList.remove("dragover");
    });
  }
  dropEl.addEventListener("drop", (e) => {
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length) onFiles(files, "拖放文件");
  });
}

bindDropzone(
  $("#search-drop"),
  $("#search-file"),
  (files, src) => setSearchFile(files[0], src),
  () => !searchEntry,
);
$("#search-file").addEventListener("change", (e) => {
  if (e.target.files?.[0]) setSearchFile(e.target.files[0], "本地选择");
});

bindDropzone(
  $("#add-drop"),
  $("#add-file"),
  (files, src) => appendAddFiles(files, src),
  () => addEntries.length === 0,
);
$("#add-file").addEventListener("change", (e) => {
  if (e.target.files?.length) {
    appendAddFiles([...e.target.files], "本地选择");
    e.target.value = "";
  }
});

/* Global Clipboard Paste -> Routes Explicitly to Active Mode */
document.addEventListener("paste", (e) => {
  const items = [...(e.clipboardData?.items || [])].filter((x) =>
    x.type.startsWith("image/"),
  );
  if (!items.length) return;
  e.preventDefault();
  const files = [];
  for (const item of items) {
    const blob = item.getAsFile();
    if (!blob) continue;
    pasteSeq += 1;
    const ext = MIME_EXT[blob.type] || "png";
    files.push(new File([blob], `pasted-image-${pasteSeq}.${ext}`, { type: blob.type }));
  }
  if (!files.length) return;

  flashPasteIndicator();
  if (activeMode === "add") {
    appendAddFiles(files, "剪贴板粘贴");
    showStatus(`已粘贴至「添加入库」：当前共 ${addEntries.length} 张待入库图片`, "info");
  } else {
    setSearchFile(files[0], "剪贴板粘贴");
    showStatus(`已粘贴至「搜索查询」：${files[0].name}`, "info");
  }
});

/* Top-K Chips Sync */
const limitInput = $("#search-limit");
const topkChips = [...document.querySelectorAll("[data-topk]")];
function syncTopkChips() {
  const val = String(limitInput.value);
  for (const chip of topkChips) {
    chip.classList.toggle("active", chip.dataset.topk === val);
  }
}
for (const chip of topkChips) {
  chip.addEventListener("click", () => {
    limitInput.value = chip.dataset.topk;
    syncTopkChips();
  });
}
limitInput.addEventListener("input", syncTopkChips);

/* Job Polling */
async function waitForJob(jobId, runningLabel) {
  while (true) {
    const poll = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/wait?timeout=25`);
    const job = await poll.json();
    if (!poll.ok) throw Error(extractError(job, poll.statusText));
    if (job.status === "failed") throw Error(job.error || "后台任务执行失败");
    if (job.status === "completed") return job;
    showStatus(job.status === "running" ? runningLabel : "任务排队中，等待空闲 Worker…", "busy");
  }
}

function setBusyState(busy) {
  isBusy = busy;
  $("#search-submit").disabled = busy || !searchEntry;
  $("#add-submit").disabled = busy || !addEntries.length;
}

/* Submit Search */
$("#search").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (isBusy || !searchEntry) return;
  setBusyState(true);
  startBusyTimer();
  showStatus("正在上传查询图片并提交检索任务…", "busy");
  resultsGrid.replaceChildren();

  try {
    const body = new FormData();
    body.append("image", searchEntry.file);
    const limit = Math.max(1, Math.min(100, Number(limitInput.value) || 10));
    limitInput.value = String(limit);
    syncTopkChips();
    body.append("limit", String(limit));

    const r = await fetch("/api/search", { method: "POST", body });
    const queued = await r.json();
    if (!r.ok) throw Error(extractError(queued, r.statusText));

    const job = await waitForJob(queued.job_id, "后台正在提取特征并检索相似图片…");
    const d = job.result;
    const matches = d.results || [];
    const qdrantMs =
      d.qdrant_search_seconds == null ? null : `${(d.qdrant_search_seconds * 1000).toFixed(1)} ms`;
    const featMs =
      d.timing?.feature_worker_seconds == null
        ? null
        : `${(d.timing.feature_worker_seconds * 1000).toFixed(1)} ms`;

    const parts = [`找到 ${matches.length} 个候选`];
    if (qdrantMs) parts.push(`Qdrant ${qdrantMs}`);
    if (featMs) parts.push(`特征 ${featMs}`);

    showStatus(`检索完成 · ${parts.join(" · ")}`, "ok");
    resultsSection.hidden = false;
    resultsSummary.textContent = parts.join(" · ");

    if (!matches.length) {
      const empty = document.createElement("div");
      empty.className = "empty-box";
      empty.style.gridColumn = "1 / -1";
      empty.textContent = "当前图库中没有找到相似候选图片。";
      resultsGrid.replaceChildren(empty);
    } else {
      const cards = matches.map((x, idx) => {
        const card = document.createElement("article");
        card.className = "result-card";

        const thumb = document.createElement("div");
        thumb.className = "result-thumb";
        const imgUrl = `/image/${x.id}`;
        const img = document.createElement("img");
        img.src = imgUrl;
        img.loading = "lazy";
        img.alt = `候选图片 #${idx + 1}`;
        const rank = document.createElement("span");
        rank.className = "rank-pill";
        rank.textContent = `#${idx + 1}`;
        thumb.append(img, rank);
        thumb.addEventListener("click", () =>
          openLightbox(imgUrl, `${x.id} · 相似度 ${Number(x.score).toFixed(4)}`, imgUrl),
        );

        const cardBody = document.createElement("div");
        cardBody.className = "result-body";

        const scoreRow = document.createElement("div");
        scoreRow.className = "score-row";
        const sLabel = document.createElement("span");
        sLabel.className = "score-label";
        sLabel.textContent = "相似度";
        const sVal = document.createElement("span");
        sVal.className = "score-val";
        const numericScore = Number(x.score) || 0;
        sVal.textContent = numericScore.toFixed(4);
        scoreRow.append(sLabel, sVal);

        const meter = document.createElement("div");
        meter.className = "score-meter";
        const fill = document.createElement("div");
        fill.className = "score-fill";
        fill.style.width = `${Math.max(2, Math.min(100, numericScore * 100)).toFixed(1)}%`;
        meter.append(fill);

        const idRow = document.createElement("div");
        idRow.className = "id-row";
        const idSpan = document.createElement("span");
        idSpan.className = "id-short";
        idSpan.title = x.id || "";
        idSpan.textContent = shortId(x.id);
        idRow.append(idSpan, makeCopyButton(x.id || ""));

        cardBody.append(scoreRow, meter, idRow);
        card.append(thumb, cardBody);
        return card;
      });
      resultsGrid.replaceChildren(...cards);
    }
  } catch (err) {
    showStatus(`检索失败：${err.message}`, "error");
  } finally {
    setBusyState(false);
  }
});

$("#clear-results").addEventListener("click", () => {
  resultsGrid.replaceChildren();
  resultsSection.hidden = true;
});

/* Submit Add / Batch Add */
function createAddedRow(item) {
  const row = document.createElement("div");
  row.className = "added-row";

  const left = document.createElement("div");
  left.className = "added-left";
  const imgUrl = `/image/${item.id}`;
  const img = document.createElement("img");
  img.src = imgUrl;
  img.loading = "lazy";
  img.alt = "已入库图片";
  img.addEventListener("click", () => openLightbox(imgUrl, item.id, imgUrl));

  const info = document.createElement("div");
  const idLine = document.createElement("div");
  idLine.className = "mono";
  idLine.style.fontSize = "13px";
  idLine.title = item.id;
  idLine.textContent = shortId(item.id);

  const chips = document.createElement("div");
  chips.className = "chip-row";
  chips.style.marginTop = "4px";
  const stateChip = document.createElement("span");
  stateChip.className = item.already_present ? "chip" : "chip ok";
  stateChip.textContent = item.already_present ? "原图已存在" : "新写入原图";
  const featChip = document.createElement("span");
  featChip.className = "chip";
  featChip.textContent = item.index_reused ? "复用已有索引" : "已写入向量索引";
  chips.append(stateChip, featChip);

  info.append(idLine, chips);
  left.append(img, info);
  row.append(left, makeCopyButton(item.id));
  return row;
}

$("#add").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (isBusy || !addEntries.length) return;
  setBusyState(true);
  startBusyTimer();
  const isBatch = addEntries.length > 1;
  showStatus(
    isBatch ? `正在上传 ${addEntries.length} 张图片并提交批量入库任务…` : "正在上传图片并提交入库任务…",
    "busy",
  );

  try {
    const body = new FormData();
    let path = "/api/add";
    if (isBatch) {
      path = "/api/add/batch";
      for (const entry of addEntries) body.append("images", entry.file);
    } else {
      body.append("image", addEntries[0].file);
    }

    const r = await fetch(path, { method: "POST", body });
    const queued = await r.json();
    if (!r.ok) throw Error(extractError(queued, r.statusText));

    const job = await waitForJob(queued.job_id, "后台正在生成特征并写入索引…");
    const d = job.result;
    const items = Array.isArray(d.items) ? d.items : [d];

    addedSection.hidden = false;
    for (const item of items.slice().reverse()) {
      addedList.prepend(createAddedRow(item));
    }
    clearAddFiles();
    showStatus(
      items.length === 1 ? `已加入图库：${shortId(items[0].id)}` : `成功入库 ${items.length} 张图片`,
      "ok",
    );
    refreshStats();
    refreshMetrics();
  } catch (err) {
    showStatus(`入库失败：${err.message}`, "error");
  } finally {
    setBusyState(false);
  }
});

$("#clear-added").addEventListener("click", () => {
  addedList.replaceChildren();
  addedSection.hidden = true;
});

/* Collection Stats & System Telemetry */
async function refreshStats() {
  try {
    const r = await fetch("/api/stats");
    const d = await r.json();
    if (!r.ok) throw Error(extractError(d, r.statusText));
    const ready = d.status === "green" && d.optimizer_status === "ok";
    const imgCount = Number(d.images).toLocaleString();
    const idxCount = Number(d.indexed_vectors).toLocaleString();

    $("#stat-images").textContent = imgCount;
    $("#stat-indexed").textContent = `${idxCount} / ${imgCount}`;
    $("#stat-collection").textContent = d.collection || "truehero_images";

    const badge = $("#qdrant-badge");
    badge.textContent = ready ? "可搜索" : `状态 ${d.status}`;
    badge.className = ready ? "chip ok" : "chip";

    topStatsDot.className = ready ? "dot ok" : "dot warn";
    topStatsText.textContent = `总计收录 ${imgCount} 张图片`;

    statsFooter.textContent =
      `当前图库：${imgCount} 张图片 · ${ready ? "数据库可搜索" : "数据库状态 " + d.status}` +
      ` · HNSW 索引 ${idxCount}/${imgCount}`;
  } catch {
    topStatsDot.className = "dot warn";
    topStatsText.textContent = "统计暂不可用";
    statsFooter.textContent = "图库统计暂不可用";
  }
}

function miniMeter(label, pctValue) {
  const wrap = document.createElement("div");
  wrap.className = "mini-meter";
  const text = document.createElement("span");
  text.textContent = label;
  const track = document.createElement("div");
  track.className = "mini-track";
  const fill = document.createElement("div");
  fill.className = "mini-fill";
  const clamped = Math.max(0, Math.min(100, Number(pctValue) || 0));
  fill.style.width = `${clamped}%`;
  track.append(fill);
  wrap.append(text, track);
  return wrap;
}

function renderFeatureInstances(workers) {
  const hosts = new Map();
  for (const worker of workers) {
    const name = worker.node || worker.host;
    if (!hosts.has(name)) hosts.set(name, { sample: null, gpus: new Map(), busy: 0, total: 0 });
    const host = hosts.get(name);
    host.total += 1;
    if (worker.status === "busy") host.busy += 1;
    const sample = worker.telemetry;
    if (!sample) continue;
    if (!host.sample || sample.sampled_at_unix > host.sample.sampled_at_unix) {
      host.sample = sample;
    }
    for (const gpu of sample.gpus || []) {
      const key = gpu.uuid || JSON.stringify([worker.host, gpu.index]);
      const previous = host.gpus.get(key);
      if (!previous || sample.sampled_at_unix > previous.sampledAt) {
        host.gpus.set(key, { gpu, sampledAt: sample.sampled_at_unix });
      }
    }
  }

  const hostCards = [];
  let gpuCount = 0;
  const sortedHosts = [...hosts].sort(([a], [b]) => a.localeCompare(b));
  for (const [name, { sample, gpus, busy, total }] of sortedHosts) {
    gpuCount += gpus.size;
    const hostMetrics = sample?.host;
    const memory = hostMetrics?.memory;
    const available = memory?.available_bytes == null ? "—" : mib(memory.available_bytes);

    const card = document.createElement("section");
    card.className = "host-card";

    const top = document.createElement("div");
    top.className = "host-top";
    const heading = document.createElement("h4");
    heading.textContent = name;
    const workerChip = document.createElement("span");
    workerChip.className = busy > 0 ? "chip accent num" : "chip ok num";
    workerChip.textContent = busy > 0 ? `${busy}/${total} 忙碌` : `${total} 在线`;
    top.append(heading, workerChip);

    const meta = document.createElement("div");
    meta.className = "host-meta";
    meta.textContent = `CPU ${percent(hostMetrics?.cpu_utilization_percent)} · 内存 ${percent(memory?.used_percent)} 已用 · ${available} 可用`;
    card.append(top, meta);

    if (!gpus.size) {
      const none = document.createElement("div");
      none.className = "host-meta";
      none.textContent = "GPU 遥测不可用";
      card.append(none);
    }

    for (const { gpu } of gpus.values()) {
      const box = document.createElement("div");
      box.className = "gpu-box";

      const gHead = document.createElement("div");
      gHead.className = "gpu-head";
      const label = document.createElement("strong");
      label.textContent = gpu.uuid
        ? `${gpu.name} · ${gpu.uuid.slice(-8)}`
        : `GPU ${gpu.index} · ${gpu.name}`;
      if (gpu.uuid) label.title = gpu.uuid;

      const temp = document.createElement("span");
      temp.className = "mono host-meta";
      const tStr = gpu.temperature_c == null ? "—" : `${gpu.temperature_c}°C`;
      const wStr = gpu.power_watts == null ? "" : ` · ${Math.round(gpu.power_watts)}W`;
      temp.textContent = `${tStr}${wStr}`;
      gHead.append(label, temp);

      const vramPct =
        gpu.memory_total_bytes > 0
          ? (gpu.memory_used_bytes / gpu.memory_total_bytes) * 100
          : 0;
      const meters = document.createElement("div");
      meters.className = "gpu-meter-row";
      meters.append(
        miniMeter(`利用率 ${percent(gpu.utilization_percent)}`, gpu.utilization_percent),
        miniMeter(
          `显存 ${mib(gpu.memory_used_bytes)} / ${mib(gpu.memory_total_bytes)}`,
          vramPct,
        ),
      );

      box.append(gHead, meters);
      card.append(box);
    }

    hostCards.push(card);
  }

  if (!hosts.size) {
    featureInstanceSummary.textContent = "当前没有特征 Worker 心跳";
    const empty = document.createElement("div");
    empty.className = "empty-box";
    empty.textContent = "暂无在线的特征生成节点心跳。";
    featureHosts.replaceChildren(empty);
  } else {
    featureInstanceSummary.textContent = `${hosts.size} 个在线节点 · ${gpuCount ? gpuCount + " 张可见 GPU" : "GPU 遥测不可用"}`;
    featureHosts.replaceChildren(...hostCards);
  }
}

async function refreshMetrics() {
  try {
    const r = await fetch("/api/metrics");
    const d = await r.json();
    if (!r.ok) throw Error(extractError(d, r.statusText));

    const feature = d.feature.queue,
      user = d.user.queue,
      collection = d.vector.collection;

    $("#user-running").textContent = String(user.counts.running);
    $("#user-queued").textContent = `${user.counts.queued} 个任务`;
    $("#user-hour").textContent = `${Number(user.completed_last_hour || 0).toLocaleString()} 个`;
    $("#user-p50").textContent = formatDuration(user.p50_duration_seconds);

    $("#feat-running").textContent = String(feature.counts.running);
    $("#feat-queued").textContent = `${feature.counts.queued} 个任务`;
    $("#feat-hour").textContent = `${Number(feature.completed_last_hour || 0).toLocaleString()} 个`;
    $("#feat-model").textContent = d.feature.model_id || "—";

    if (collection.points != null) {
      $("#stat-images").textContent = Number(collection.points).toLocaleString();
    }
    if (collection.indexed_vectors != null && collection.points != null) {
      $("#stat-indexed").textContent = `${Number(collection.indexed_vectors).toLocaleString()} / ${Number(collection.points).toLocaleString()}`;
    }
    $("#stat-segments").textContent = `${collection.segments?.toLocaleString() ?? "—"} · CPU 检索`;
    if (collection.name) {
      $("#stat-collection").textContent = collection.name;
    }

    renderFeatureInstances(feature.workers || []);
    metricsUpdatedAt = new Date(d.device.sampled_at_unix * 1000).toLocaleTimeString();
    metricTime.textContent = `更新时间：${metricsUpdatedAt}`;
  } catch (e) {
    if (metricsUpdatedAt) {
      metricTime.textContent = `状态更新失败 · 上次更新 ${metricsUpdatedAt}`;
    } else {
      metricTime.textContent = `暂时无法读取实例状态（${e.message}）`;
      featureInstanceSummary.textContent = "暂时无法读取实例状态";
    }
  }
}

refreshStats();
refreshMetrics();
setInterval(refreshStats, 30000);
setInterval(refreshMetrics, 5000);
