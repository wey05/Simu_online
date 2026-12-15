"use strict";

/* ==========================================================================
   simu_online front-end — state, API helpers, views
   ========================================================================== */

const state = {
  status: null,
  teams: [],
  maps: [],
  selectedTeams: new Set(),
  selectedMaps: new Set(),
  currentJob: null,
  activeJob: null,
  latestResult: null,
  latestJob: null,
  recentDone: [],
  doneTotal: 0,
  estimateRefs: [],
  pollTimer: null,
  pollingId: null,
  pollingInFlight: false,
  pollFailures: 0,
  view: "dashboard",
  activeTab: "rank",
  modalTeamId: null,
  teamSearch: "",
  teamFilter: "all",
  teamEmptyMode: "upload",
  pickSearch: "",
  pickFilter: "all",
  mode: "round_robin",
  games: 5,
  side: "both",
  workers: 8,
  ranking: "winrate",
  timeout: 180,
  shuffle: false,
  seed: 0,
  historyPage: 0,
  historyPageSize: 15,
  historyTotal: 0,
  historyQuery: "",
  historyStatus: "",
  historyLoading: false,
  historyLoaded: false,
  historyReq: 0,
  historyJobs: [],
  selectedJobs: new Set(),
  uploadFile: null,
  uploading: false,
  uploadHideTimer: null,
  creating: false,
};

const $ = (id) => document.getElementById(id);
const api = async (path, opts = {}) => {
  const response = await fetch(path, opts);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
};

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
));
const fmt = (value, digits = 2) => (
  value === undefined || value === null || value === "" || Number.isNaN(Number(value))
    ? "-"
    : Number(value).toFixed(digits)
);
const pct = (value) => fmt(value, 2) + "%";
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const VIEW_META = {
  dashboard: { title: "概览", subtitle: "今天想测哪一队？", crumb: "OVERVIEW" },
  teams: { title: "队伍", subtitle: "本地预置与你的上传队伍", crumb: "TEAM ROSTER" },
  battle: { title: "对战", subtitle: "选队伍、地图和赛制，然后开跑", crumb: "MATCH SETUP" },
  results: { title: "评测详情", subtitle: "总排名、分图胜率与对阵关系", crumb: "MATCH REPORT" },
  history: { title: "历史", subtitle: "每一次评测都留有记录，可以复用配置", crumb: "TASK ARCHIVE" },
};

const AVATAR_PALETTE = [
  ["#3c8f60", "#245c3f"],
  ["#c9752d", "#8e4a19"],
  ["#3d7ea6", "#25536f"],
  ["#a9504a", "#75312c"],
  ["#77863c", "#4f5a25"],
  ["#b38a3a", "#7c5d1e"],
  ["#478b85", "#2b5b57"],
  ["#6b5a9f", "#463a72"],
  ["#9a5b84", "#693c5a"],
  ["#4e698c", "#33465f"],
];

const ICONS = {
  check: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 6.8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.8v11.4m0 0 4.1-4.1M12 15.2 7.9 11.1M4.5 19.5h15" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  rename: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m4.5 16.8-.6 3.3 3.3-.6L19 7.7l-2.9-2.9L4.5 16.8Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="m14.5 6.2 3 3" stroke="currentColor" stroke-width="1.6"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.5h5V7M7 7l.8 12h8.4L17 7M10.2 10.3v5.5M13.8 10.3v5.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 6 6-6 6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

/* ---------------- formatting / identity helpers ---------------- */
function teamPalette(name) {
  let hash = 0;
  for (const ch of String(name || "?")) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}
function avatarStyle(name) {
  const [from, to] = teamPalette(name);
  return `background:linear-gradient(145deg,${from},${to})`;
}
function avatarHtml(name, size = "") {
  return `<span class="avatar ${size}" style="${avatarStyle(name)}">${esc((name || "?").slice(0, 1))}</span>`;
}
function teamById(id) {
  return state.teams.find((team) => team.id === id) || null;
}
function isBuiltinTeam(id) {
  const team = teamById(id);
  return !!(team && team.builtin);
}
function teamKindHtml(team) {
  if (!team) return '<span class="team-kind uploaded">上传</span>';
  return team.builtin
    ? '<span class="team-kind builtin">预置</span>'
    : '<span class="team-kind uploaded">上传</span>';
}
function orderedSelectedTeams() {
  return [...state.selectedTeams].map(teamById).filter(Boolean);
}
function modeLabel(mode) {
  return mode === "single" ? "单挑" : "循环赛";
}
function sideLabel(side) {
  return { both: "红蓝都打", red: "只打红", blue: "只打蓝" }[side] || side;
}
function rankingLabel(ranking) {
  return { winrate: "胜率优先", points: "积分优先", avg_points: "场均分优先" }[ranking] || ranking;
}
function kindLabel(kind) {
  return {
    normal: "正常",
    crash_both: "双方崩溃",
    crash_red: "红方崩溃",
    crash_blue: "蓝方崩溃",
    timeout_both: "双方超时",
    timeout_red: "红方超时",
    timeout_blue: "蓝方超时",
    fatal: "严重异常",
    runner_error: "运行器异常",
    unknown: "未知",
  }[kind] || kind;
}
function statusLabel(status) {
  return { queued: "排队中", running: "运行中", done: "已完成", error: "失败" }[status] || status || "?";
}
function pad2(value) {
  return String(value).padStart(2, "0");
}
function formatDuration(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return "—";
  const total = Math.max(1, Math.round(Number(seconds)));
  if (total < 60) return `${total} 秒`;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes < 60) return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}
function formatClock(timestamp) {
  const d = new Date(Number(timestamp) * 1000);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function formatMoneyDate(timestamp) {
  const d = new Date(Number(timestamp) * 1000);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${formatClock(timestamp)}`;
}
function formatDateLabel(timestamp) {
  const d = new Date(Number(timestamp) * 1000);
  const now = new Date();
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const days = Math.round((todayStart - dayStart) / 86400000);
  const week = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][d.getDay()];
  if (days === 0) return `今天 · ${d.getMonth() + 1}月${d.getDate()}日 ${week}`;
  if (days === 1) return `昨天 · ${d.getMonth() + 1}月${d.getDate()}日 ${week}`;
  const year = d.getFullYear() === now.getFullYear() ? "" : `${d.getFullYear()}年`;
  return `${year}${d.getMonth() + 1}月${d.getDate()}日 ${week}`;
}
function formatBytes(bytes) {
  if (!Number.isFinite(Number(bytes))) return "0 KB";
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/* ---------------- map previews ---------------- */
function mapSvg(map) {
  const rows = map.grid || [];
  const width = Number(map.width || map.size || (rows[0] ? rows[0].length : 0));
  const height = Number(map.height || rows.length);
  if (!rows.length || !width || !height) {
    return '<span class="map-missing">NO PREVIEW</span>';
  }
  let cells = "";
  for (let y = 0; y < rows.length; y += 1) {
    const row = String(rows[y]);
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === ch) end += 1;
      if (ch === "r" || ch === "t") {
        cells += `<rect class="cell-${ch}" x="${x}" y="${y}" width="${end - x}" height="1"/>`;
      }
      x = end;
    }
  }
  return `<svg class="map-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${cells}</svg>`;
}
function renderHeroArena() {
  const box = $("hero-arena");
  if (!box) return;
  const map = state.maps.find((item) => item.name === "default") || state.maps[0];
  if (!map) {
    box.innerHTML = '<div class="arena-missing">地图预览暂不可用</div>';
    $("hero-map-label").textContent = "MAP OFFLINE";
    return;
  }
  $("hero-map-label").textContent = `${String(map.name).toUpperCase()} · ${map.size}×${map.size}`;
  const markers = `
    <span class="arena-scan"></span>
    <span class="arena-marker red u1"></span><span class="arena-marker red u2"></span><span class="arena-marker red u3"></span>
    <span class="arena-marker blue u4"></span><span class="arena-marker blue u5"></span><span class="arena-marker blue u6"></span>
  `;
  box.innerHTML = mapSvg(map) + markers;
}

/* ---------------- toast / modals ---------------- */
let toastTimer = null;
function toast(text, kind = "ok") {
  const el = $("toast");
  el.textContent = text;
  el.className = `toast ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 4200);
}
function syncBodyLock() {
  const open = !$("modal").classList.contains("hidden") || !$("confirm-modal").classList.contains("hidden");
  document.body.classList.toggle("modal-open", open);
}
function openRename(team, title = "给队伍取个名字") {
  if (!team || team.builtin) return;
  state.modalTeamId = team.id;
  $("modal-title").textContent = title;
  $("modal-hint").textContent = "上传后可以随时重命名。";
  $("modal-input").value = team.name || "";
  $("modal").classList.remove("hidden");
  syncBodyLock();
  setTimeout(() => {
    $("modal-input").focus();
    $("modal-input").select();
  }, 30);
}
function closeModal() {
  $("modal").classList.add("hidden");
  state.modalTeamId = null;
  syncBodyLock();
}
async function saveRename() {
  const team = teamById(state.modalTeamId);
  if (!team) return closeModal();
  const name = $("modal-input").value.trim();
  if (!name) return toast("名字不能为空", "bad");
  $("modal-save").disabled = true;
  try {
    await api(`/api/teams/${encodeURIComponent(team.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    closeModal();
    await loadTeams();
    toast(`已重命名为「${name}」`);
  } catch (error) {
    toast(error.message, "bad");
  } finally {
    $("modal-save").disabled = false;
  }
}

let confirmResolver = null;
function confirmDialog({ title, message, confirmLabel = "删除" }) {
  if (confirmResolver) {
    const stale = confirmResolver;
    confirmResolver = null;
    stale(false);
  }
  return new Promise((resolve) => {
    confirmResolver = resolve;
    $("confirm-title").textContent = title;
    $("confirm-message").textContent = message;
    $("confirm-ok").textContent = confirmLabel;
    $("confirm-modal").classList.remove("hidden");
    syncBodyLock();
    setTimeout(() => $("confirm-cancel").focus(), 30);
  });
}
function resolveConfirm(value) {
  const resolver = confirmResolver;
  confirmResolver = null;
  $("confirm-modal").classList.add("hidden");
  syncBodyLock();
  if (resolver) resolver(value);
}

/* ---------------- theme ---------------- */
function applyTheme(theme) {
  const next = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("simu-theme", next); } catch (error) { /* storage may be disabled */ }
  const button = $("theme-toggle");
  const meta = $("theme-color");
  if (button) {
    button.setAttribute("aria-label", next === "dark" ? "切换到浅色主题" : "切换到深色主题");
    button.title = next === "dark" ? "切换到浅色主题" : "切换到深色主题";
  }
  if (meta) meta.setAttribute("content", next === "dark" ? "#0b0e0b" : "#f2f0e9");
}
function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
}

/* ---------------- route / views ---------------- */
function setView(view) {
  if (!VIEW_META[view]) view = "dashboard";
  const changed = state.view !== view;
  state.view = view;
  document.querySelectorAll(".view").forEach((node) => node.classList.remove("active"));
  $(`view-${view}`)?.classList.add("active");
  const navView = view === "results" ? "history" : view;
  document.querySelectorAll(".nav-item").forEach((button) => {
    const active = button.dataset.view === navView;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  const meta = VIEW_META[view];
  $("page-title").textContent = meta.title;
  $("page-subtitle").textContent = meta.subtitle;
  $("page-crumb").textContent = meta.crumb;
  document.title = `${meta.title} · simu_online`;
  if (location.hash !== `#${view}`) history.replaceState(null, "", `#${view}`);

  if (view === "dashboard") renderDashboard();
  if (view === "teams") renderTeams();
  if (view === "battle") renderBattle();
  if (view === "results") renderResultView();
  if (view === "history") {
    renderHistory();
    if (state.historyLoaded) loadHistory();
  }
  if (changed) window.scrollTo(0, 0);
}

/* ---------------- status ---------------- */
async function loadStatus() {
  const data = await api("/api/status");
  state.status = data;
  const badge = $("platform-badge");
  badge.classList.remove("ok", "bad");
  if (data.platform_found) {
    badge.classList.add("ok");
    badge.querySelector("span:last-child").textContent = "官方平台就绪";
    $("platform-alert").classList.add("hidden");
  } else {
    badge.classList.add("bad");
    badge.querySelector("span:last-child").textContent = "未找到平台";
    $("platform-alert").classList.remove("hidden");
  }
  const maxWorkers = Number(data.max_workers || 24);
  const defaultWorkers = clamp(Number(data.default_workers || 8), 1, maxWorkers);
  state.workers = defaultWorkers;
  state.games = Number(data.default_games || 5);
  state.ranking = "winrate";
  state.side = "both";
  state.selectedMaps = new Set((data.default_maps || []).map(String));
  $("workers").max = String(maxWorkers);
  $("workers").value = String(defaultWorkers);
  $("workers-max-label").textContent = String(maxWorkers);
  $("workers-value").textContent = String(defaultWorkers);
  updateRangeFill($("workers"));
  $("upload-limit").textContent = `${data.max_upload_mb || 100} MB`;
}

/* ---------------- teams ---------------- */
function teamSearchMatches(team, query) {
  if (!query) return true;
  const hay = `${team.name || ""} ${team.description || ""} ${team.agent || ""}`.toLowerCase();
  return hay.includes(query);
}
function teamFilterMatches(team, filter) {
  if (filter === "builtin") return !!team.builtin;
  if (filter === "uploaded") return !team.builtin;
  if (filter === "selected") return state.selectedTeams.has(team.id);
  return true;
}
function teamCardHtml(team) {
  const selected = state.selectedTeams.has(team.id);
  const builtin = !!team.builtin;
  const index = builtin ? state.teams.filter((item) => item.builtin).indexOf(team) + 1 : 0;
  const name = team.name || team.id;
  const description = team.description || (builtin ? "本地预置队伍" : team.agent || "本地上传");
  const meta = builtin
    ? `<span class="team-kind builtin">预置</span><span>SEED ${pad2(index)}</span>`
    : '<span class="team-kind uploaded">上传</span><span>LOCAL</span>';
  const manage = builtin ? "" : `
    <button class="icon-btn" type="button" data-action="rename" title="重命名" aria-label="重命名 ${esc(name)}">${ICONS.rename}</button>
    <button class="icon-btn danger" type="button" data-action="delete" title="删除" aria-label="删除 ${esc(name)}">${ICONS.trash}</button>`;
  return `
    <article class="team-card${selected ? " selected" : ""}" data-team-id="${esc(team.id)}">
      <div class="team-main">
        ${avatarHtml(name)}
        <div class="team-info">
          <div class="team-name"><b title="${esc(name)}">${esc(name)}</b></div>
          <div class="team-desc" title="${esc(description)}">${esc(description)}</div>
        </div>
      </div>
      <div class="team-foot">
        <span class="team-meta">${meta}</span>
        <div class="team-actions">
          <button class="select-chip${selected ? " on" : ""}" type="button" data-action="select" aria-pressed="${selected}" title="${selected ? "从本次评测中移除" : "加入本次评测"}">
            ${selected ? ICONS.check : ICONS.plus}<span>${selected ? "已派出" : "派出"}</span>
          </button>
          <button class="icon-btn" type="button" data-action="download" title="打包下载代码和资源" aria-label="下载 ${esc(name)} 的代码">${ICONS.download}</button>
          ${manage}
        </div>
      </div>
    </article>`;
}
function setTeamEmptyMode(mode) {
  state.teamEmptyMode = mode;
  if (mode === "upload") {
    $("team-empty-title").textContent = "还没有上传队伍";
    $("team-empty-text").textContent = "上传一个 agent.py 或带资源的压缩包，马上就能加入评测。";
    $("team-empty-action").textContent = "上传第一支队伍";
  } else if (mode === "selected") {
    $("team-empty-title").textContent = "还没有派出队伍";
    $("team-empty-text").textContent = "点队伍卡片上的「派出」，或者去对战页统一挑人。";
    $("team-empty-action").textContent = "去对战页挑人";
  } else {
    $("team-empty-title").textContent = "没有找到匹配的队伍";
    $("team-empty-text").textContent = "换个关键词，或把筛选切回全部看看。";
    $("team-empty-action").textContent = "清除筛选";
  }
}
function renderTeams() {
  const all = state.teams;
  const builtinCount = all.filter((team) => team.builtin).length;
  const uploadedCount = all.length - builtinCount;
  const selectedCount = state.selectedTeams.size;
  $("team-total").textContent = `${all.length} 支`;
  $("count-all").textContent = all.length;
  $("count-builtin").textContent = builtinCount;
  $("count-uploaded").textContent = uploadedCount;
  $("count-selected").textContent = selectedCount;
  $("nav-team-count").textContent = all.length || "-";
  document.querySelectorAll("#team-filter .filter-btn").forEach((button) => {
    button.classList.toggle("active", button.dataset.filter === state.teamFilter);
  });

  const query = state.teamSearch.trim().toLowerCase();
  const list = all.filter((team) => teamSearchMatches(team, query) && teamFilterMatches(team, state.teamFilter));
  const grid = $("team-grid");
  grid.innerHTML = list.map(teamCardHtml).join("");
  grid.classList.toggle("hidden", list.length === 0);
  $("team-empty").classList.toggle("hidden", list.length > 0);
  if (!list.length) {
    if (!all.length && state.teamFilter === "all" && !query) setTeamEmptyMode("upload");
    else if (state.teamFilter === "selected" && !query) setTeamEmptyMode("selected");
    else if (state.teamFilter === "uploaded" && !query && uploadedCount === 0) setTeamEmptyMode("upload");
    else setTeamEmptyMode("clear");
  }
  renderPickGrid();
  updateLaunchSummary();
}
async function loadTeams() {
  state.teams = await api("/api/teams");
  const valid = new Set(state.teams.map((team) => team.id));
  for (const id of [...state.selectedTeams]) {
    if (!valid.has(id)) state.selectedTeams.delete(id);
  }
  renderTeams();
  renderSelectedTray();
  renderDashboard();
  updateNavSelected();
}
function updateNavSelected() {
  const badge = $("nav-selected-count");
  badge.textContent = state.selectedTeams.size;
  badge.classList.toggle("hidden", state.selectedTeams.size === 0);
}
function syncSelectionViews() {
  renderTeams();
  renderSelectedTray();
  updateNavSelected();
}
function toggleTeamSelection(id, { notify = true } = {}) {
  if (!teamById(id)) return;
  if (state.selectedTeams.has(id)) {
    state.selectedTeams.delete(id);
  } else {
    if (state.mode === "single" && state.selectedTeams.size >= 2) {
      if (notify) toast("单挑模式只能选择 2 支队伍，先取消一支。", "bad");
      return;
    }
    state.selectedTeams.add(id);
  }
  syncSelectionViews();
}
async function deleteTeam(team) {
  const ok = await confirmDialog({
    title: `删除「${team.name}」？`,
    message: "该队伍的文件和资源会从本地移除，此操作不可恢复。",
  });
  if (!ok) return;
  try {
    await api(`/api/teams/${encodeURIComponent(team.id)}`, { method: "DELETE" });
    state.selectedTeams.delete(team.id);
    await loadTeams();
    if (state.currentJob) renderJob();
    toast(`已删除「${team.name}」`);
  } catch (error) {
    toast(error.message, "bad");
  }
}

/* ---------------- team upload ---------------- */
function isAcceptedFile(name) {
  return /\.(py|zip|rar|7z|tar|tgz|gz|tbz2)$/i.test(name) || /\.(tar\.gz|tar\.bz2)$/i.test(name);
}
function setUploadMessage(text, kind = "") {
  const el = $("upload-msg");
  el.textContent = text;
  el.className = `msg${kind ? ` ${kind}` : ""}`;
}
function uploadIdleUi() {
  const hasFile = !!state.uploadFile;
  $("drop-idle").classList.toggle("hidden", hasFile);
  $("drop-file").classList.toggle("hidden", !hasFile);
  $("upload-btn").disabled = !hasFile || state.uploading;
  $("upload-clear").disabled = state.uploading;
  $("upload-name").disabled = state.uploading;
  $("drop-zone").classList.toggle("disabled", state.uploading);
  if (hasFile) {
    const file = state.uploadFile;
    const lower = file.name.toLowerCase();
    let ext = lower.split(".").pop() || "file";
    if (lower.endsWith(".tar.gz")) ext = "tgz";
    if (lower.endsWith(".tar.bz2")) ext = "tbz";
    $("drop-file-ext").textContent = ext.slice(0, 4).toUpperCase();
    $("drop-file-name").textContent = file.name;
    $("drop-file-size").textContent = formatBytes(file.size);
  }
}
function stageUploadFile(file) {
  if (state.uploading) return;
  if (!file) {
    setUploadMessage("先选一个 agent.py 或压缩包", "bad");
    return;
  }
  if (!isAcceptedFile(file.name)) {
    const message = "格式不支持：请上传 agent.py、zip、rar、7z 或 tar.gz";
    setUploadMessage(message, "bad");
    toast(message, "bad");
    return;
  }
  const maxBytes = Number(state.status?.max_upload_mb || 100) * 1024 * 1024;
  if (file.size > maxBytes) {
    const message = `文件超过 ${state.status?.max_upload_mb || 100} MB 上限`;
    setUploadMessage(message, "bad");
    toast(message, "bad");
    return;
  }
  state.uploadFile = file;
  setUploadMessage("");
  $("upload-progress").classList.add("hidden");
  uploadIdleUi();
}
function clearUploadFile() {
  if (state.uploading) return;
  state.uploadFile = null;
  $("upload-file").value = "";
  $("upload-name").value = "";
  $("upload-progress").classList.add("hidden");
  setUploadMessage("");
  uploadIdleUi();
}
function setUploadProgress(percent, text, indeterminate = false) {
  const box = $("upload-progress");
  box.classList.remove("hidden");
  box.classList.toggle("indeterminate", indeterminate);
  if (!indeterminate) $("upload-progress-bar").style.width = `${clamp(percent, 0, 100)}%`;
  $("upload-progress-text").textContent = text || "";
}
function beginUpload() {
  if (state.uploading) return;
  const file = state.uploadFile;
  if (!file) {
    setUploadMessage("先选一个 agent.py 或压缩包", "bad");
    return;
  }
  const hadName = !!$("upload-name").value.trim();
  state.uploading = true;
  uploadIdleUi();
  setUploadMessage("");
  setUploadProgress(0, "上传 0%");
  const form = new FormData();
  form.append("file", file);
  form.append("name", $("upload-name").value.trim());
  const xhr = new XMLHttpRequest();
  xhr.open("POST", "/api/teams/upload");
  xhr.upload.onprogress = (event) => {
    if (!event.lengthComputable) return;
    const percent = event.loaded / event.total * 100;
    setUploadProgress(percent, `上传 ${percent.toFixed(0)}%`);
  };
  xhr.upload.onload = () => setUploadProgress(100, "服务器校验中…", true);
  xhr.onerror = () => {
    state.uploading = false;
    uploadIdleUi();
    $("upload-progress").classList.add("hidden");
    setUploadMessage("网络错误，请重试", "bad");
    toast("上传失败：网络错误", "bad");
  };
  xhr.onload = async () => {
    let data = {};
    try { data = JSON.parse(xhr.responseText || "{}"); } catch (error) { /* keep empty */ }
    if (xhr.status < 200 || xhr.status >= 300 || data.ok === false) {
      state.uploading = false;
      uploadIdleUi();
      $("upload-progress").classList.add("hidden");
      const message = data.error || `HTTP ${xhr.status}`;
      setUploadMessage(message, "bad");
      toast("上传失败：" + message, "bad");
      return;
    }
    state.uploading = false;
    setUploadProgress(100, "完成");
    state.uploadFile = null;
    $("upload-file").value = "";
    $("upload-name").value = "";
    uploadIdleUi();
    setUploadMessage(`已添加：${data.team.name}`, "ok");
    await loadTeams();
    if (state.mode !== "single" || state.selectedTeams.size < 2) {
      state.selectedTeams.add(data.team.id);
      syncSelectionViews();
    } else {
      toast("队伍已上传；当前单挑模式已满 2 支队伍", "bad");
    }
    toast(`已上传「${data.team.name}」`);
    clearTimeout(state.uploadHideTimer);
    state.uploadHideTimer = setTimeout(() => $("upload-progress").classList.add("hidden"), 900);
    if (!hadName) openRename(data.team, "给新队伍取个名字");
  };
  xhr.send(form);
}

/* ---------------- maps / pick grid / battle config ---------------- */
function renderMaps() {
  const grid = $("maps-grid");
  grid.innerHTML = state.maps.map((map) => {
    const selected = state.selectedMaps.has(map.name);
    return `
      <button class="map-option${selected ? " active" : ""}" type="button" data-map="${esc(map.name)}" aria-pressed="${selected}">
        <span class="map-thumb">${mapSvg(map)}<span class="map-check">${ICONS.check}</span></span>
        <span class="map-meta"><span class="map-name">${esc(map.name)}</span><span class="map-size">${map.size}×${map.size}</span></span>
      </button>`;
  }).join("");
  $("map-selected-label").textContent = `已选 ${state.selectedMaps.size} 张`;
}
function pickMatches(team) {
  const query = state.pickSearch.trim().toLowerCase();
  if (query && !`${team.name || ""} ${team.description || ""} ${team.agent || ""}`.toLowerCase().includes(query)) return false;
  return teamFilterMatches(team, state.pickFilter);
}
function renderPickGrid() {
  const all = state.teams;
  $("pick-count-all").textContent = all.length;
  $("pick-count-builtin").textContent = all.filter((team) => team.builtin).length;
  $("pick-count-uploaded").textContent = all.filter((team) => !team.builtin).length;
  document.querySelectorAll("#pick-filter .filter-btn").forEach((button) => {
    button.classList.toggle("active", button.dataset.filter === state.pickFilter);
  });
  const list = all.filter(pickMatches);
  const grid = $("pick-grid");
  grid.innerHTML = list.map((team) => {
    const selected = state.selectedTeams.has(team.id);
    return `
      <button class="pick${selected ? " active" : ""}" type="button" data-team-id="${esc(team.id)}" aria-pressed="${selected}">
        <span class="pick-check"></span>
        ${avatarHtml(team.name, "xs")}
        <span class="pick-name">${esc(team.name)}</span>
        <span class="pick-tag">${team.builtin ? "PRE" : "UPLOAD"}</span>
      </button>`;
  }).join("");
  grid.classList.toggle("hidden", list.length === 0);
  $("pick-empty").classList.toggle("hidden", list.length > 0);
  const count = state.selectedTeams.size;
  $("selected-count").textContent = `已选 ${count} 队`;
  renderSelectedTray();
  updateLaunchSummary();
}
function renderSelectedTray() {
  const teams = orderedSelectedTeams();
  const tray = $("selected-tray");
  tray.classList.toggle("hidden", teams.length === 0);
  tray.innerHTML = teams.map((team) => `
    <span class="selected-chip" title="${esc(team.name)}">
      <span>${esc(team.name)}</span>
      <button class="chip-remove" type="button" data-remove-team="${esc(team.id)}" aria-label="移除 ${esc(team.name)}">×</button>
    </span>`).join("");
  updateNavSelected();
  const count = state.selectedTeams.size;
  $("selected-count").textContent = `已选 ${count} 队`;
}
function updateRangeFill(input) {
  if (!input) return;
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const value = Number(input.value || 0);
  const ratio = max > min ? (value - min) / (max - min) * 100 : 0;
  input.style.setProperty("--fill", `${clamp(ratio, 0, 100)}%`);
}
function syncBattleControls() {
  const maxWorkers = Number(state.status?.max_workers || 24);
  state.workers = clamp(Number(state.workers || 8), 1, maxWorkers);
  state.games = Number(state.games || 5);
  state.timeout = clamp(Number(state.timeout || 180), 10, 900);
  state.seed = Math.max(0, Number(state.seed || 0));
  document.querySelectorAll("#mode-seg .seg").forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === state.mode);
  });
  document.querySelectorAll("#games-seg .seg").forEach((button) => {
    button.classList.toggle("active", Number(button.dataset.games) === state.games);
  });
  document.querySelectorAll("#side-seg .seg").forEach((button) => {
    button.classList.toggle("active", button.dataset.side === state.side);
  });
  $("ranking").value = state.ranking;
  $("timeout").value = String(state.timeout);
  $("seed").value = String(state.seed);
  $("shuffle").checked = !!state.shuffle;
  const workers = $("workers");
  workers.max = String(maxWorkers);
  workers.value = String(state.workers);
  $("workers-value").textContent = String(state.workers);
  $("workers-max-label").textContent = String(maxWorkers);
  updateRangeFill(workers);
}
function getLaunchNumbers() {
  const n = orderedSelectedTeams().length;
  const mapCount = state.selectedMaps.size;
  const pairs = state.mode === "single" ? (n === 2 ? 1 : 0) : n * (n - 1) / 2;
  const sides = state.side === "both" ? 2 : 1;
  const legs = pairs * mapCount * sides;
  const games = legs * state.games;
  return { n, mapCount, pairs, legs, games };
}
function estimateDuration(legs, games, workers) {
  if (!legs || !games || !workers) return null;
  const refs = (state.estimateRefs || []).filter((ref) => (
    ref && ref.duration > 0 && ref.workers > 0 && ref.total_legs > 0 && ref.games_per_side > 0
  ));
  if (!refs.length) return null;
  const sameGames = refs.filter((ref) => ref.games_per_side === games);
  const source = sameGames.length ? sameGames : refs;
  const normalized = source.map((ref) => (
    ref.duration * ref.workers / (ref.total_legs * ref.games_per_side)
  )).filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  if (!normalized.length) return null;
  const median = normalized[Math.floor(normalized.length / 2)];
  // Tiny runs are dominated by process startup; avoid promising "1 second".
  return Math.max(3, median * legs * games / workers);
}
function updateLaunchSummary() {
  const numbers = getLaunchNumbers();
  const { n, mapCount, pairs, legs, games } = numbers;
  const teams = orderedSelectedTeams();
  const singleWrong = state.mode === "single" && n !== 2;
  const valid = n >= 2 && !singleWrong && mapCount > 0;
  $("launch-pairs").textContent = pairs;
  $("launch-legs").textContent = legs;
  $("launch-games").textContent = games;
  $("selected-count").textContent = `已选 ${n} 队`;

  let summary;
  if (n < 2) summary = "至少选择 2 支队伍，再配置赛制和地图。";
  else if (singleWrong) summary = "单挑模式需要恰好 2 支队伍，请调整当前选择。";
  else if (!mapCount) summary = "至少选择 1 张地图，才能生成有效对局。";
  else summary = `${modeLabel(state.mode)} · ${n} 支队伍 · ${mapCount} 张地图 · 每边 ${state.games} 局`;
  $("launch-summary").textContent = summary;

  const lineup = $("launch-lineup");
  if (!teams.length) {
    lineup.innerHTML = '<span class="launch-placeholder">尚未选择队伍</span>';
  } else {
    const shown = teams.slice(0, 8);
    lineup.innerHTML = shown.map((team) => {
      const [from] = teamPalette(team.name);
      return `<span class="launch-team" title="${esc(team.name)}"><i style="background:${from}"></i><span>${esc(team.name)}</span></span>`;
    }).join("") + (teams.length > shown.length
      ? `<span class="launch-team"><span>+${teams.length - shown.length}</span></span>` : "");
  }

  const mapNames = state.maps.filter((map) => state.selectedMaps.has(map.name)).map((map) => map.name);
  $("launch-config").innerHTML = `
    <div class="config-row"><span>赛制</span><b>${esc(modeLabel(state.mode))}</b></div>
    <div class="config-row"><span>每边局数</span><b>${state.games} 局 / 图</b></div>
    <div class="config-row"><span>红蓝</span><b>${esc(sideLabel(state.side))}</b></div>
    <div class="config-row"><span>排序</span><b>${esc(rankingLabel(state.ranking))}</b></div>
    <div class="config-row"><span>地图</span><b title="${esc(mapNames.join(", "))}">${esc(mapNames.join(" · ") || "未选择")}</b></div>
    <div class="config-row"><span>并发</span><b>${state.workers} 进程</b></div>`;

  // estimateDuration() takes games per leg (per side per map), not the total
  // number of games across the whole job.
  const seconds = valid ? estimateDuration(legs, state.games, state.workers) : null;
  if (seconds !== null) {
    $("launch-eta").textContent = `≈ ${formatDuration(seconds)}`;
    $("launch-eta-note").textContent = `按 ${state.estimateRefs.length} 条历史任务估算`;
  } else {
    $("launch-eta").textContent = "—";
    $("launch-eta-note").textContent = valid
      ? (state.estimateRefs.length ? "暂无同类任务样本" : "暂无历史数据")
      : "等待配置";
  }

  const button = $("start-btn");
  button.disabled = !valid || state.creating;
  button.querySelector("span").textContent = state.creating ? "创建任务中…" : (valid ? "开始评测" : "还不能开始");
}
function renderBattle() {
  syncBattleControls();
  renderMaps();
  renderPickGrid();
  renderSelectedTray();
  updateLaunchSummary();
}

/* ---------------- job polling ---------------- */
function clearPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = null;
  state.pollingId = null;
  state.pollingInFlight = false;
  state.pollFailures = 0;
}
function startPolling(jobId) {
  clearPolling();
  state.pollingId = jobId;
  state.pollTimer = setInterval(pollActive, 1000);
  pollActive();
}
function jobMetaText(job) {
  const names = (job.team_ids || []).map((id) => (teamById(id) || {}).name || id);
  const parts = [
    modeLabel(job.mode),
    names.join(" / "),
    (job.maps || []).join(", "),
    `每边 ${job.games_per_side} 局/图`,
    `并发 ${job.workers}`,
    sideLabel(job.side_mode),
  ];
  if (job.status === "running") {
    const done = Number(job.done_legs || 0);
    const total = Number(job.total_legs || 0);
    parts.push(`${done}/${total} legs · ${fmt(job.progress, 1)}%`);
    if (job.started && done > 0 && total > done) {
      const elapsed = Math.max(0, Date.now() / 1000 - Number(job.started));
      parts.push(`已运行 ${formatDuration(elapsed)} · 预计还需 ${formatDuration(elapsed / done * (total - done))}`);
    }
  } else if (job.status === "queued") {
    parts.push("等待前序任务结束");
  } else if (job.status === "error") {
    parts.push("错误：" + String(job.error || "未知错误").replace(/\s+/g, " ").slice(0, 180));
  }
  return parts.join(" · ");
}
function renderResultPending(job) {
  const box = $("result-pending");
  if (!job) return;
  const isError = job.status === "error";
  box.classList.toggle("error", isError);
  $("result-pending-icon").textContent = isError ? "!" : "◌";
  $("result-pending-title").textContent = isError ? "评测失败" : statusLabel(job.status);
  $("result-pending-sub").textContent = isError ? "任务没有正常结束，可以回到对战页调整配置后重试。" : "任务已经创建，完成后会自动切换到结果页。";
  $("result-pending-bar").style.width = `${clamp(Number(job.progress || 0), 0, 100)}%`;
  const parts = [job.id, modeLabel(job.mode), `${job.done_legs || 0}/${job.total_legs || 0} legs`];
  if (isError && job.error) parts.push(String(job.error).replace(/\s+/g, " ").slice(0, 240));
  $("result-pending-meta").textContent = parts.filter(Boolean).join(" · ");
}
function renderJob() {
  const pill = $("active-job-pill");
  const topJob = state.activeJob || state.currentJob;
  if (!topJob) {
    pill.classList.add("hidden");
  } else {
    const status = topJob.status || "?";
    pill.classList.remove("hidden", "done", "error");
    if (status === "done") pill.classList.add("done");
    if (status === "error") pill.classList.add("error");
    const progress = topJob.total_legs
      ? `${topJob.done_legs || 0}/${topJob.total_legs}`
      : "";
    $("active-job-text").textContent = `${statusLabel(status)}${progress ? ` · ${progress}` : ""}`;
  }

  const current = state.currentJob;
  const cardJob = state.activeJob || (current && current.status === "error" ? current : null);
  const card = $("battle-job");
  card.classList.toggle("hidden", !cardJob);
  if (cardJob) {
    const status = cardJob.status || "?";
    $("battle-job-title").textContent = statusLabel(status);
    $("battle-job-id").textContent = cardJob.id || "";
    const pillState = $("battle-job-state");
    pillState.className = `state-pill ${status}`;
    pillState.textContent = statusLabel(status);
    $("battle-progress").style.width = `${clamp(Number(cardJob.progress || 0), 0, 100)}%`;
    $("battle-job-meta").textContent = jobMetaText(cardJob);
    const spinner = $("job-spinner");
    spinner.className = `job-spinner${status === "queued" ? " idle" : ""}${status === "error" ? " error" : ""}`;
  }
  if (current) renderResultPending(current);
}
async function pollActive() {
  if (state.pollingInFlight) return;
  const jobId = state.pollingId;
  if (!jobId) return;
  state.pollingInFlight = true;
  try {
    const data = await api(`/api/jobs/${encodeURIComponent(jobId)}`);
    if (state.pollingId !== jobId) return;
    const job = data.job;
    state.pollFailures = 0;
    if (job.status === "queued" || job.status === "running") {
      state.activeJob = job;
      if (state.currentJob && state.currentJob.id === job.id) state.currentJob = job;
      renderJob();
      if (!$("result-pending").classList.contains("hidden") && state.currentJob?.id === job.id) {
        renderResultPending(job);
      }
      return;
    }

    clearPolling();
    state.activeJob = null;
    state.currentJob = job;
    if (job.status === "done") {
      state.latestJob = job;
      state.latestResult = job.result || state.latestResult;
    }
    renderJob();
    const view = state.view;
    if (job.status === "done" && job.result) {
      if (view === "battle" || view === "results") {
        setView("results");
      } else {
        renderResult(job);
      }
      toast("评测完成，排名已生成");
    } else {
      if (view === "results") renderResultView();
      toast("任务失败：" + String(job.error || "未知错误").slice(0, 160), "bad");
    }
    await Promise.allSettled([loadHistory(), loadInsights()]);
    if (state.view === "dashboard") renderDashboard();
    renderResultPending(job);
  } catch (error) {
    if (state.pollingId !== jobId) return;
    state.pollFailures += 1;
    if (state.pollFailures >= 3) {
      clearPolling();
      toast("进度更新中断，请检查服务后刷新页面", "bad");
    }
  } finally {
    state.pollingInFlight = false;
  }
}
async function loadActive() {
  try {
    for (const status of ["running", "queued"]) {
      const data = await api(`/api/jobs?status=${status}&limit=1&offset=0`);
      const item = data.items?.[0];
      if (!item) continue;
      const detail = await api(`/api/jobs/${encodeURIComponent(item.id)}`);
      state.activeJob = detail.job;
      if (!state.currentJob) state.currentJob = detail.job;
      renderJob();
      startPolling(detail.job.id);
      return;
    }
  } catch (error) { /* status is surfaced by the later loaders */ }
}
async function startJob() {
  if (state.creating) return;
  const teamIds = [...state.selectedTeams];
  const maps = [...state.selectedMaps];
  if (teamIds.length < 2) return toast("至少选择 2 支队伍", "bad");
  if (state.mode === "single" && teamIds.length !== 2) return toast("单挑模式必须恰好 2 支队伍", "bad");
  if (!maps.length) return toast("至少选择 1 张地图", "bad");
  const payload = {
    mode: state.mode,
    team_ids: teamIds,
    maps,
    games_per_side: state.games,
    workers: Number(state.workers),
    side_mode: state.side,
    ranking: state.ranking,
    timeout: Number(state.timeout),
    shuffle: !!state.shuffle,
    seed: Number(state.seed),
  };
  state.creating = true;
  updateLaunchSummary();
  $("start-msg").textContent = "创建任务…";
  try {
    const data = await api("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    state.activeJob = data.job;
    state.currentJob = data.job;
    $("start-msg").textContent = "";
    state.creating = false;
    updateLaunchSummary();
    renderJob();
    startPolling(data.job.id);
    loadHistory();
    toast("任务已创建，正在排队/运行", "ok");
    // Make sure the progress strip at the top of the battle page is visible.
    if (state.view === "battle") window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    state.creating = false;
    updateLaunchSummary();
    $("start-msg").textContent = error.message;
    toast(error.message, "bad");
  }
}

/* ---------------- latest / insights ---------------- */
function renderDashboard() {
  const builtinCount = state.teams.filter((team) => team.builtin).length;
  const uploadedCount = state.teams.length - builtinCount;
  document.querySelectorAll('[data-preset="builtin"]').forEach((button) => {
    button.classList.toggle("hidden", builtinCount < 2);
  });
  $("stat-builtin").textContent = builtinCount || "-";
  $("stat-uploaded").textContent = uploadedCount;
  $("stat-done").textContent = state.doneTotal || 0;
  $("stat-maps").textContent = state.maps.length || "-";

  const detailButton = $("latest-detail");
  detailButton.disabled = !state.latestResult;
  const result = state.latestResult;
  const latestJob = state.latestJob;
  const latestBox = $("latest-result");
  if (!result) {
    $("latest-sub").textContent = "最近一次完成的任务";
    latestBox.innerHTML = '<div class="mini-empty" style="padding:22px 2px 18px">还没有完成的排名结果。选好队伍、地图和赛制，跑完第一场就会出现在这里。</div>';
  } else {
    const when = latestJob?.finished ? formatMoneyDate(latestJob.finished) : "最近";
    $("latest-sub").textContent = `最近一次完成 · ${when} · ${modeLabel(latestJob?.mode || result.mode)} · ${latestJob?.team_ids?.length || result.rows.length} 支队伍`;
    latestBox.innerHTML = result.rows.slice(0, 5).map((row, index) => {
      const team = teamById(row.id);
      const kind = teamKindHtml(team);
      return `
        <div class="latest-row">
          <span class="latest-rank r${index + 1}">${row.rank}</span>
          <span class="latest-team">
            ${avatarHtml(row.name, "sm")}
            <span class="latest-name-wrap"><span class="latest-name" title="${esc(row.name)}">${esc(row.name)}</span>${kind}</span>
          </span>
          <span class="latest-bar"><i style="width:${clamp(Number(row.winrate || 0), 0, 100).toFixed(1)}%"></i></span>
          <span class="latest-metrics"><b class="latest-pct">${pct(row.winrate)}</b><span class="latest-meta">${row.points} 分</span></span>
        </div>`;
    }).join("");
  }

  const recentBox = $("dash-jobs");
  if (!state.recentDone.length) {
    recentBox.innerHTML = '<div class="mini-empty">暂无已完成任务。</div>';
  } else {
    recentBox.innerHTML = state.recentDone.slice(0, 3).map((job) => {
      const duration = job.started && job.finished ? job.finished - job.started : null;
      return `
        <button class="recent-job" type="button" data-job-id="${esc(job.id)}">
          <span class="recent-mode">${job.mode === "single" ? "1V1" : "RR"}</span>
          <span class="recent-main">
            <span class="recent-teams" title="${esc((job.teams || []).join(" / "))}">${esc((job.teams || []).join(" / "))}</span>
            <span class="recent-meta">${esc((job.maps || []).join(", "))} · ${job.games_per_side} 局/边 · ${duration !== null ? formatDuration(duration) : `${job.workers} 并发`}</span>
          </span>
          <span class="recent-time">${job.finished ? formatClock(job.finished) : ""}</span>
        </button>`;
    }).join("");
  }
  renderJob();
}
async function loadInsights() {
  try {
    const data = await api("/api/jobs?status=done&limit=30&offset=0");
    state.doneTotal = Number(data.total || 0);
    state.recentDone = data.items || [];
    state.estimateRefs = state.recentDone.filter((job) => (
      job.started && job.finished && job.total_legs && job.games_per_side && job.workers
    )).map((job) => ({
      duration: Number(job.finished) - Number(job.started),
      workers: Number(job.workers),
      total_legs: Number(job.total_legs),
      games_per_side: Number(job.games_per_side),
    }));
    renderDashboard();
  } catch (error) { /* dashboard stays usable without historical insights */ }
}
async function loadLatest() {
  try {
    const data = await api("/api/jobs?status=done&limit=1&offset=0");
    const item = data.items?.[0];
    if (!item) {
      state.latestJob = null;
      state.latestResult = null;
      renderDashboard();
      return;
    }
    const detail = await api(`/api/jobs/${encodeURIComponent(item.id)}`);
    state.latestJob = detail.job;
    state.latestResult = detail.job.result || null;
    if (!state.currentJob) state.currentJob = detail.job;
    renderJob();
    renderDashboard();
  } catch (error) { /* surfaced by top-level init */ }
}

/* ---------------- results ---------------- */
function renderResultView() {
  const job = state.currentJob;
  if (job?.result) {
    $("result-empty").classList.add("hidden");
    $("result-pending").classList.add("hidden");
    $("result-content").classList.remove("hidden");
    renderResult(job);
    return;
  }
  $("result-content").classList.add("hidden");
  if (job && (job.status === "queued" || job.status === "running" || job.status === "error")) {
    $("result-empty").classList.add("hidden");
    $("result-pending").classList.remove("hidden");
    renderResultPending(job);
    return;
  }
  $("result-pending").classList.add("hidden");
  $("result-empty").classList.remove("hidden");
}
function renderMatchupCards(result) {
  const box = $("matchup-grid");
  const byTeam = new Map();
  for (const row of result.rows) byTeam.set(row.id, { row, opponents: [] });
  for (const pair of result.pairs) {
    if (byTeam.has(pair.a)) {
      byTeam.get(pair.a).opponents.push({
        id: pair.b, wins: pair.a_wins, losses: pair.b_wins, draws: pair.draws, games: pair.games,
      });
    }
    if (byTeam.has(pair.b)) {
      byTeam.get(pair.b).opponents.push({
        id: pair.a, wins: pair.b_wins, losses: pair.a_wins, draws: pair.draws, games: pair.games,
      });
    }
  }
  const names = Object.fromEntries(result.rows.map((row) => [row.id, row.name]));
  const ranks = Object.fromEntries(result.rows.map((row) => [row.id, row.rank]));
  box.innerHTML = result.rows.map((row) => {
    const info = byTeam.get(row.id);
    const [color] = teamPalette(row.name);
    const total = info.opponents.reduce((acc, item) => {
      acc.wins += item.wins; acc.losses += item.losses; acc.draws += item.draws;
      return acc;
    }, { wins: 0, losses: 0, draws: 0 });
    const lines = info.opponents
      .slice()
      .sort((a, b) => (ranks[a.id] || 999) - (ranks[b.id] || 999))
      .map((opponent) => {
        const rate = opponent.games ? opponent.wins / opponent.games * 100 : 0;
        return `
          <div class="matchup-row">
            <div class="matchup-opp" title="${esc(names[opponent.id] || opponent.id)}">vs ${esc(names[opponent.id] || opponent.id)}</div>
            <div class="matchup-score">${opponent.wins}W-${opponent.losses}L-${opponent.draws}D</div>
            <div class="matchup-rate">${pct(rate)}</div>
            <div class="matchup-bar"><i style="width:${clamp(rate, 0, 100).toFixed(1)}%"></i></div>
          </div>`;
      }).join("");
    return `
      <div class="matchup-card" style="--team:${color}">
        <div class="matchup-head">
          ${avatarHtml(row.name, "sm")}
          <span class="matchup-name" title="${esc(row.name)}">${esc(row.name)}</span>
          <span class="matchup-total">总 ${total.wins}-${total.losses}-${total.draws}</span>
        </div>
        ${lines || '<div class="matchup-empty">没有可展示的对阵</div>'}
      </div>`;
  }).join("");
}
function renderMatrix(result) {
  const table = $("matrix-table");
  if (!result.rows.length) {
    table.innerHTML = "";
    return;
  }
  const pairMap = new Map();
  for (const pair of result.pairs) {
    pairMap.set([pair.a, pair.b].sort().join("|"), pair);
  }
  const head = `<thead><tr><th>队伍</th>${result.rows.map((row) => `
    <th><span class="matrix-col-team"><span class="matrix-col-name" title="${esc(row.name)}">${esc(row.name)}</span></span></th>`).join("")}</tr></thead>`;
  const body = result.rows.map((row) => {
    const cells = result.rows.map((col) => {
      if (row.id === col.id) return '<td><span class="matrix-cell matrix-self">—</span></td>';
      const pair = pairMap.get([row.id, col.id].sort().join("|"));
      if (!pair || !pair.games) return '<td><span class="matrix-empty">·</span></td>';
      const wins = row.id === pair.a ? pair.a_wins : pair.b_wins;
      const losses = row.id === pair.a ? pair.b_wins : pair.a_wins;
      const rate = wins / pair.games * 100;
      const kind = rate >= 55 ? "win" : (rate <= 45 ? "loss" : "draw");
      return `<td title="${esc(row.name)} vs ${esc(col.name)}">
        <span class="matrix-cell ${kind}">
          <span class="matrix-rate">${pct(rate)}</span>
          <span class="matrix-record">${wins}-${losses}-${pair.draws}</span>
        </span>
      </td>`;
    }).join("");
    return `
      <tr>
        <td><span class="matrix-row-team">${avatarHtml(row.name, "xs")}<span class="matrix-row-name" title="${esc(row.name)}">${esc(row.name)}</span></span></td>
        ${cells}
      </tr>`;
  }).join("");
  table.innerHTML = head + `<tbody>${body}</tbody>`;
}
function renderResult(job) {
  const result = job.result;
  if (!result) return;
  $("result-empty").classList.add("hidden");
  $("result-pending").classList.add("hidden");
  $("result-content").classList.remove("hidden");

  $("result-job-id").textContent = job.id || result.job_id || "-";
  $("result-title-text").textContent = `${modeLabel(result.mode)} · ${result.maps.length} 图 · ${result.games_total} 局`;
  $("result-subtitle").textContent = `排序：${rankingLabel(result.ranking)} · 每边 ${result.games_per_side} 局/图 · ${sideLabel(job.side_mode || result.side_mode)} · 并发 ${job.workers ?? "-"} · 完成于 ${job.finished ? formatMoneyDate(job.finished) : "—"}`;

  const summaries = [
    ["地图", result.maps.join(" / ")],
    ["参赛队伍", result.rows.length],
    ["总局数", result.games_total],
    ["异常 leg", result.bad_legs],
    ["对局类型", Object.entries(result.kinds || {}).map(([kind, count]) => `${kindLabel(kind)} ${count}`).join(" · ") || "—"],
  ];
  $("result-summary").innerHTML = summaries.map(([label, value]) => `<span>${esc(label)} <b>${esc(value)}</b></span>`).join("");

  $("podium").innerHTML = result.rows.slice(0, 3).map((row, index) => {
    const team = teamById(row.id);
    return `
      <div class="podium-card ${["first", "second", "third"][index] || ""}">
        <span class="podium-rank">${row.rank}</span>
        ${avatarHtml(row.name, "sm")}
        <span class="podium-body">
          <span class="podium-name" title="${esc(row.name)}">${esc(row.name)}</span>
          <span class="podium-meta">${teamKindHtml(team)}<span>${row.w} 胜 · ${row.points} 分</span></span>
        </span>
        <span class="podium-rate">${pct(row.winrate)}</span>
      </div>`;
  }).join("");

  $("rank-body").innerHTML = result.rows.map((row) => {
    const team = teamById(row.id);
    const bad = Number(row.bad_legs || 0);
    return `
      <tr>
        <td><span class="rank-badge r${row.rank <= 3 ? row.rank : ""}">${row.rank}</span></td>
        <td>
          <span class="team-cell">
            ${avatarHtml(row.name, "xs")}
            <span class="team-cell-name" title="${esc(row.name)}">${esc(row.name)}</span>
            ${teamKindHtml(team)}
          </span>
        </td>
        <td>${row.games}</td><td>${row.w}</td><td>${row.l}</td><td>${row.d}</td>
        <td class="rate-cell">
          <span class="rate-text">${pct(row.winrate)}</span>
          <span class="rate-bar"><i style="width:${clamp(Number(row.winrate || 0), 0, 100).toFixed(1)}%"></i></span>
        </td>
        <td>${row.points}</td><td>${fmt(row.avg_points, 3)}</td>
        <td>${row.metric_games ? fmt(row.avg_steps, 1) : "-"}</td>
        <td>${row.metric_games ? fmt(row.avg_time, 2) : "-"}</td>
        <td>${row.metric_games ? fmt(row.avg_fps, 1) : "-"}</td>
        <td class="${bad ? "bad-num" : ""}">${bad}</td>
      </tr>`;
  }).join("");

  $("map-head").innerHTML = `<th>队伍</th>${result.maps.map((map) => `<th>${esc(map)}</th>`).join("")}`;
  $("map-body").innerHTML = result.rows.map((row) => `
    <tr>
      <td><span class="team-cell">${avatarHtml(row.name, "xs")}<span class="team-cell-name" title="${esc(row.name)}">${esc(row.name)}</span></span></td>
      ${result.maps.map((map) => {
        const data = row.per_map?.[map];
        if (!data || !data.games) return '<td><span class="heat-inner" style="--heat:0%"><span class="heat-rate">-</span><span class="heat-record">未上场</span></span></td>';
        const rate = Number(data.winrate || 0);
        return `<td class="heat-cell"><span class="heat-inner" style="--heat:${(clamp(rate, 0, 100) * 0.36).toFixed(1)}%">
          <span class="heat-rate">${pct(rate)}</span>
          <span class="heat-record">${data.w}W-${data.l}L-${data.d}D</span>
        </span></td>`;
      }).join("")}
    </tr>`).join("");

  renderMatchupCards(result);
  renderMatrix(result);
  setTab(state.activeTab);
  $("export-csv").onclick = () => {
    if (state.currentJob?.id) window.location = `/api/jobs/${encodeURIComponent(state.currentJob.id)}/csv`;
  };
  $("rerun-config").onclick = () => {
    if (!state.currentJob) return;
    applyConfig(state.currentJob);
    setView("battle");
    toast("已载入本次评测的配置，调整后可重新开始");
  };
}
function setTab(tab) {
  if (!["rank", "map", "pair", "matrix"].includes(tab)) tab = "rank";
  state.activeTab = tab;
  document.querySelectorAll("#result-tabs .tab").forEach((button) => {
    const active = button.dataset.tab === tab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  ["rank", "map", "pair", "matrix"].forEach((name) => {
    $(`tab-${name}`).classList.toggle("active", name === tab);
  });
}

/* ---------------- history ---------------- */
function updateHistorySelection() {
  const jobs = state.historyJobs || [];
  const count = state.selectedJobs.size;
  const deleteButton = $("history-delete-selected");
  deleteButton.disabled = count === 0;
  deleteButton.textContent = count ? `删除选中 (${count})` : "删除选中";
  $("history-selected-info").textContent = count ? `已选择 ${count} 条任务` : "未选择任务";
  const checkAll = $("history-check-all");
  const allSelected = jobs.length > 0 && jobs.every((job) => state.selectedJobs.has(job.id));
  const someSelected = jobs.some((job) => state.selectedJobs.has(job.id));
  checkAll.disabled = jobs.length === 0;
  checkAll.checked = allSelected;
  checkAll.indeterminate = someSelected && !allSelected;
}
function renderHistory() {
  const box = $("history-list");
  const jobs = state.historyJobs || [];
  const total = Number(state.historyTotal || 0);
  const pages = Math.max(1, Math.ceil(total / state.historyPageSize));
  $("history-total").textContent = `${total} 条`;
  $("history-page").textContent = `${state.historyPage + 1} / ${pages}`;
  $("history-prev").disabled = state.historyPage <= 0;
  $("history-next").disabled = state.historyPage >= pages - 1;
  $("history-check-all").checked = false;
  updateHistorySelection();
  if (!jobs.length) {
    box.innerHTML = `
      <div class="empty">
        <div class="empty-icon">◷</div>
        <h3>没有匹配的历史任务</h3>
        <p>换一个关键词或状态筛选试试，也可以去对战页开一局新的评测。</p>
      </div>`;
    return;
  }
  let lastDate = "";
  const parts = [];
  for (const job of jobs) {
    const dateLabel = formatDateLabel(job.created);
    if (dateLabel !== lastDate) {
      lastDate = dateLabel;
      parts.push(`<div class="history-date">${esc(dateLabel)}</div>`);
    }
    const selected = state.selectedJobs.has(job.id);
    const teamNames = (job.teams || []).join(" / ") || "未知队伍";
    const done = Number(job.done_legs || 0);
    const legsTotal = Number(job.total_legs || 0);
    const stateText = `${statusLabel(job.status)}${legsTotal ? ` · ${done}/${legsTotal}` : ""}`;
    parts.push(`
      <article class="history-item${selected ? " selected" : ""}" data-job-id="${esc(job.id)}">
        <input class="history-check" type="checkbox" ${selected ? "checked" : ""} aria-label="选择任务 ${esc(job.id)}">
        <div class="history-main">
          <div class="history-topline">
            <span class="history-mode">${job.mode === "single" ? "单挑" : "循环"}</span>
            <span class="history-title" title="${esc(teamNames)}">${esc(teamNames)}</span>
          </div>
          <div class="history-meta">${esc(job.id)} · ${esc((job.maps || []).join(", "))} · 每边 ${job.games_per_side} 局 · 并发 ${job.workers}</div>
        </div>
        <div class="history-side">
          <span class="h-state ${esc(job.status)}">${esc(stateText)}</span>
          <div class="history-actions">
            <button class="h-btn primary" type="button" data-action="view">查看</button>
            <button class="h-btn" type="button" data-action="config">复用配置</button>
            <button class="h-btn del" type="button" data-action="delete">删除</button>
          </div>
        </div>
      </article>`);
  }
  box.innerHTML = parts.join("");
}
async function loadHistory(showLoading = false) {
  const requestId = ++state.historyReq;
  state.historyLoading = true;
  if (showLoading) {
    $("history-list").innerHTML = `<div class="history-skeleton">${"<div class='skeleton-row'></div>".repeat(5)}</div>`;
  }
  try {
    const params = new URLSearchParams({
      limit: String(state.historyPageSize),
      offset: String(state.historyPage * state.historyPageSize),
      q: state.historyQuery,
      status: state.historyStatus,
    });
    const data = await api("/api/jobs?" + params.toString());
    if (requestId !== state.historyReq) return;
    state.historyJobs = data.items || [];
    state.historyTotal = Number(data.total || 0);
    if (!state.historyJobs.length && state.historyPage > 0 && state.historyTotal > 0) {
      state.historyPage = Math.max(0, Math.ceil(state.historyTotal / state.historyPageSize) - 1);
      state.historyLoading = false;
      return loadHistory(false);
    }
    const ids = new Set(state.historyJobs.map((job) => job.id));
    state.selectedJobs = new Set([...state.selectedJobs].filter((id) => ids.has(id)));
    renderHistory();
  } catch (error) {
    if (requestId !== state.historyReq) return;
    $("history-list").innerHTML = `<div class="empty"><div class="empty-icon">!</div><h3>加载失败</h3><p>${esc(error.message)}</p></div>`;
    $("history-total").textContent = "0 条";
    $("history-page").textContent = "1 / 1";
    $("history-prev").disabled = true;
    $("history-next").disabled = true;
  } finally {
    if (requestId === state.historyReq) state.historyLoading = false;
  }
}
async function deleteHistoryJob(job) {
  const ok = await confirmDialog({
    title: "删除这条历史任务？",
    message: `任务 ${job.id} 的结果记录会被移除，此操作不可恢复。`,
  });
  if (!ok) return;
  try {
    await api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: "DELETE" });
    state.selectedJobs.delete(job.id);
    removeJobFromState(job.id);
    await Promise.allSettled([loadHistory(), loadLatest(), loadInsights()]);
    if (state.view === "results") renderResultView();
    renderJob();
    renderDashboard();
    toast("已删除历史任务");
  } catch (error) {
    toast(error.message, "bad");
  }
}
async function batchDeleteHistory() {
  const ids = [...state.selectedJobs];
  if (!ids.length) return;
  const ok = await confirmDialog({
    title: `删除选中的 ${ids.length} 条任务？`,
    message: "已完成的任务记录会从本地移除；运行中或排队中的任务会被跳过。",
  });
  if (!ok) return;
  try {
    const data = await api("/api/jobs/batch-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    for (const id of data.deleted || []) state.selectedJobs.delete(id);
    for (const id of data.deleted || []) removeJobFromState(id);
    await Promise.allSettled([loadHistory(), loadLatest(), loadInsights()]);
    if (state.view === "results") renderResultView();
    renderJob();
    renderDashboard();
    const skipped = data.skipped?.length || 0;
    toast(`已删除 ${(data.deleted || []).length} 条${skipped ? `，跳过 ${skipped} 条` : ""}`);
  } catch (error) {
    toast(error.message, "bad");
  }
}
function removeJobFromState(jobId) {
  if (state.currentJob?.id === jobId) state.currentJob = null;
  if (state.activeJob?.id === jobId) {
    clearPolling();
    state.activeJob = null;
  }
  if (state.latestJob?.id === jobId) {
    state.latestJob = null;
    state.latestResult = null;
  }
  state.historyJobs = (state.historyJobs || []).filter((job) => job.id !== jobId);
}
async function viewJob(jobId) {
  try {
    const data = await api(`/api/jobs/${encodeURIComponent(jobId)}`);
    const job = data.job;
    state.currentJob = job;
    if (job.status === "queued" || job.status === "running") {
      if (!state.activeJob || state.activeJob.id === job.id) {
        state.activeJob = job;
        startPolling(job.id);
      }
    }
    renderJob();
    setView("results");
  } catch (error) {
    toast(error.message, "bad");
  }
}
async function viewJobConfig(jobId) {
  try {
    const data = await api(`/api/jobs/${encodeURIComponent(jobId)}`);
    applyConfig(data.job);
    setView("battle");
    toast("已载入历史配置，可修改后开始");
  } catch (error) {
    toast(error.message, "bad");
  }
}
function applyConfig(job) {
  if (!job) return;
  const validTeams = new Set(state.teams.map((team) => team.id));
  const validMaps = new Set(state.maps.map((map) => map.name));
  const teamIds = (job.team_ids || []).filter((id) => validTeams.has(id));
  const maps = (job.maps || []).filter((name) => validMaps.has(name));
  state.selectedTeams = new Set(teamIds);
  state.selectedMaps = new Set(maps.length ? maps : state.selectedMaps);
  state.mode = job.mode === "single" ? "single" : "round_robin";
  state.games = Number(job.games_per_side) || state.games;
  state.side = ["both", "red", "blue"].includes(job.side_mode) ? job.side_mode : "both";
  state.workers = clamp(Number(job.workers || state.workers || 8), 1, Number(state.status?.max_workers || 24));
  state.ranking = ["winrate", "points", "avg_points"].includes(job.ranking) ? job.ranking : "winrate";
  if (job.timeout !== undefined) state.timeout = clamp(Number(job.timeout) || 180, 10, 900);
  if (job.seed !== undefined) state.seed = Math.max(0, Number(job.seed) || 0);
  if (job.shuffle !== undefined) state.shuffle = !!job.shuffle;
  syncBattleControls();
  syncSelectionViews();
}

/* ---------------- dashboard presets ---------------- */
function latestTeamIds(count) {
  const ids = (state.latestResult?.rows || []).map((row) => row.id).filter((id) => teamById(id));
  if (ids.length >= count) return ids.slice(0, count);
  const fallback = state.teams.slice(0, count).map((team) => team.id);
  return [...new Set([...ids, ...fallback])].slice(0, count);
}
function applyPreset(preset) {
  const defaultMap = state.maps.find((map) => map.name === "default") || state.maps[0];
  if (!defaultMap || state.teams.length < 2) return toast("还没有可用的队伍或地图", "bad");
  if (preset === "builtin") {
    const builtinTeams = state.teams.filter((team) => team.builtin);
    if (builtinTeams.length < 2) {
      return toast("还没有本地预置队伍，先上传队伍或使用单挑速测。", "bad");
    }
    state.selectedTeams = new Set(builtinTeams.map((team) => team.id));
    state.mode = "round_robin";
    state.games = 1;
  } else {
    const ids = latestTeamIds(preset === "single" ? 2 : 3);
    state.selectedTeams = new Set(ids);
    state.mode = preset === "single" ? "single" : "round_robin";
    state.games = preset === "single" ? 1 : 3;
  }
  state.selectedMaps = new Set([defaultMap.name]);
  state.side = "both";
  state.ranking = "winrate";
  state.workers = clamp(Number(state.status?.default_workers || 8), 1, Number(state.status?.max_workers || 24));
  state.timeout = 180;
  state.shuffle = false;
  state.seed = 0;
  syncBattleControls();
  syncSelectionViews();
  setView("battle");
  toast("已载入速测配置，确认后开始", "ok");
}

/* ---------------- events ---------------- */
function bindEvents() {
  $("theme-toggle").addEventListener("click", toggleTheme);
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.view));
  });
  document.querySelectorAll("[data-go]").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.go));
  });
  $("quick-battle").addEventListener("click", () => setView("battle"));
  $("active-job-pill").addEventListener("click", () => {
    const job = state.activeJob || state.currentJob;
    if (!job) return;
    if (state.currentJob?.id !== job.id) viewJob(job.id);
    else setView("results");
  });
  $("toast").addEventListener("click", () => $("toast").classList.add("hidden"));

  // Teams roster
  document.querySelectorAll("#team-filter .filter-btn").forEach((button) => {
    button.addEventListener("click", () => {
      state.teamFilter = button.dataset.filter;
      renderTeams();
    });
  });
  $("team-search").addEventListener("input", (event) => {
    state.teamSearch = event.target.value;
    renderTeams();
  });
  $("team-empty-action").addEventListener("click", () => {
    if (state.teamEmptyMode === "upload") $("upload-file").click();
    else if (state.teamEmptyMode === "selected") setView("battle");
    else {
      state.teamFilter = "all";
      state.teamSearch = "";
      $("team-search").value = "";
      renderTeams();
    }
  });
  $("team-grid").addEventListener("click", async (event) => {
    const actionButton = event.target.closest("[data-action]");
    if (!actionButton) return;
    const card = actionButton.closest("[data-team-id]");
    if (!card) return;
    const team = teamById(card.dataset.teamId);
    if (!team) return;
    const action = actionButton.dataset.action;
    if (action === "select") {
      toggleTeamSelection(team.id);
    } else if (action === "download") {
      window.location = `/api/teams/${encodeURIComponent(team.id)}/download`;
    } else if (action === "rename") {
      openRename(team);
    } else if (action === "delete") {
      await deleteTeam(team);
    }
  });

  // Upload
  const dropZone = $("drop-zone");
  dropZone.addEventListener("click", (event) => {
    if (event.target === $("upload-file") || event.target.closest("#upload-clear")) return;
    if (!state.uploading) $("upload-file").click();
  });
  dropZone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!state.uploading) $("upload-file").click();
    }
  });
  dropZone.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (!state.uploading) dropZone.classList.add("drag");
  });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag"));
  dropZone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropZone.classList.remove("drag");
    if (state.uploading) return;
    const file = event.dataTransfer?.files?.[0];
    if (file) stageUploadFile(file);
  });
  $("upload-file").addEventListener("change", (event) => {
    if (event.target.files?.[0]) stageUploadFile(event.target.files[0]);
  });
  $("upload-clear").addEventListener("click", (event) => {
    event.stopPropagation();
    clearUploadFile();
  });
  $("upload-btn").addEventListener("click", beginUpload);
  $("upload-name").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (state.uploadFile) beginUpload();
    }
  });

  // Battle config
  document.querySelectorAll("#mode-seg .seg").forEach((button) => {
    button.addEventListener("click", () => {
      state.mode = button.dataset.mode;
      if (state.mode === "single" && state.selectedTeams.size > 2) {
        toast("单挑模式需要恰好 2 支队伍，请先减少已选队伍。", "bad");
      }
      syncBattleControls();
      updateLaunchSummary();
    });
  });
  document.querySelectorAll("#games-seg .seg").forEach((button) => {
    button.addEventListener("click", () => {
      state.games = Number(button.dataset.games);
      syncBattleControls();
      updateLaunchSummary();
    });
  });
  document.querySelectorAll("#side-seg .seg").forEach((button) => {
    button.addEventListener("click", () => {
      state.side = button.dataset.side;
      syncBattleControls();
      updateLaunchSummary();
    });
  });
  $("ranking").addEventListener("change", (event) => {
    state.ranking = event.target.value;
    updateLaunchSummary();
  });
  $("workers").addEventListener("input", (event) => {
    state.workers = Number(event.target.value);
    $("workers-value").textContent = String(state.workers);
    updateRangeFill(event.target);
    updateLaunchSummary();
  });
  $("timeout").addEventListener("input", (event) => {
    const value = Number(event.target.value);
    if (Number.isFinite(value)) state.timeout = clamp(value, 10, 900);
  });
  $("seed").addEventListener("input", (event) => {
    const value = Number(event.target.value);
    if (Number.isFinite(value)) state.seed = Math.max(0, value);
  });
  $("shuffle").addEventListener("change", (event) => {
    state.shuffle = !!event.target.checked;
  });
  $("maps-grid").addEventListener("click", (event) => {
    const option = event.target.closest("[data-map]");
    if (!option) return;
    const name = option.dataset.map;
    if (state.selectedMaps.has(name)) state.selectedMaps.delete(name);
    else state.selectedMaps.add(name);
    renderMaps();
    updateLaunchSummary();
  });
  $("maps-all").addEventListener("click", () => {
    state.selectedMaps = new Set(state.maps.map((map) => map.name));
    renderMaps();
    updateLaunchSummary();
  });
  $("maps-none").addEventListener("click", () => {
    state.selectedMaps.clear();
    renderMaps();
    updateLaunchSummary();
  });
  $("pick-filter").addEventListener("click", (event) => {
    const button = event.target.closest(".filter-btn");
    if (!button) return;
    state.pickFilter = button.dataset.filter;
    renderPickGrid();
  });
  $("pick-search").addEventListener("input", (event) => {
    state.pickSearch = event.target.value;
    renderPickGrid();
  });
  $("pick-grid").addEventListener("click", (event) => {
    const pick = event.target.closest("[data-team-id]");
    if (pick) toggleTeamSelection(pick.dataset.teamId);
  });
  $("selected-tray").addEventListener("click", (event) => {
    const remove = event.target.closest("[data-remove-team]");
    if (!remove) return;
    state.selectedTeams.delete(remove.dataset.removeTeam);
    syncSelectionViews();
  });
  $("pick-all").addEventListener("click", () => {
    let blocked = false;
    for (const team of state.teams.filter(pickMatches)) {
      if (state.selectedTeams.has(team.id)) continue;
      if (state.mode === "single" && state.selectedTeams.size >= 2) { blocked = true; break; }
      state.selectedTeams.add(team.id);
    }
    syncSelectionViews();
    if (blocked) toast("单挑模式只能选择 2 支队伍。", "bad");
  });
  $("pick-none").addEventListener("click", () => {
    state.selectedTeams.clear();
    syncSelectionViews();
  });
  $("start-btn").addEventListener("click", startJob);

  // Dashboard
  $("latest-detail").addEventListener("click", () => {
    if (state.latestJob) viewJob(state.latestJob.id);
  });
  $("dash-jobs").addEventListener("click", (event) => {
    const button = event.target.closest("[data-job-id]");
    if (button) viewJob(button.dataset.jobId);
  });
  document.querySelectorAll("[data-preset]").forEach((button) => {
    button.addEventListener("click", () => applyPreset(button.dataset.preset));
  });

  // Results tabs
  $("back-history").addEventListener("click", () => setView("history"));
  document.querySelectorAll("#result-tabs .tab").forEach((button) => {
    button.addEventListener("click", () => setTab(button.dataset.tab));
  });

  // History
  $("history-refresh").addEventListener("click", () => loadHistory(true));
  $("history-delete-selected").addEventListener("click", batchDeleteHistory);
  $("history-prev").addEventListener("click", () => {
    if (state.historyPage > 0) {
      state.historyPage -= 1;
      loadHistory(true);
    }
  });
  $("history-next").addEventListener("click", () => {
    const pages = Math.max(1, Math.ceil(state.historyTotal / state.historyPageSize));
    if (state.historyPage + 1 < pages) {
      state.historyPage += 1;
      loadHistory(true);
    }
  });
  let historyTimer = null;
  $("history-search").addEventListener("input", (event) => {
    state.historyQuery = event.target.value;
    clearTimeout(historyTimer);
    historyTimer = setTimeout(() => {
      state.historyPage = 0;
      loadHistory(true);
    }, 280);
  });
  $("history-status").addEventListener("change", (event) => {
    state.historyStatus = event.target.value;
    state.historyPage = 0;
    loadHistory(true);
  });
  $("history-check-all").addEventListener("change", (event) => {
    if (event.target.checked) state.historyJobs.forEach((job) => state.selectedJobs.add(job.id));
    else state.selectedJobs.clear();
    renderHistory();
  });
  $("history-list").addEventListener("click", (event) => {
    if (event.target.closest(".history-check")) return;
    const item = event.target.closest(".history-item");
    if (!item) return;
    const job = state.historyJobs.find((row) => row.id === item.dataset.jobId);
    if (!job) return;
    const actionButton = event.target.closest("[data-action]");
    const action = actionButton ? actionButton.dataset.action : "view";
    if (action === "delete") deleteHistoryJob(job);
    else if (action === "config") viewJobConfig(job.id);
    else viewJob(job.id);
  });
  $("history-list").addEventListener("change", (event) => {
    const checkbox = event.target.closest(".history-check");
    if (!checkbox) return;
    const item = checkbox.closest(".history-item");
    if (!item) return;
    const id = item.dataset.jobId;
    if (checkbox.checked) state.selectedJobs.add(id);
    else state.selectedJobs.delete(id);
    item.classList.toggle("selected", checkbox.checked);
    updateHistorySelection();
  });

  // Modals
  $("modal-save").addEventListener("click", saveRename);
  $("modal-cancel").addEventListener("click", closeModal);
  $("modal").addEventListener("click", (event) => {
    if (event.target.closest("[data-close]")) closeModal();
  });
  $("modal-input").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      saveRename();
    }
  });
  $("confirm-ok").addEventListener("click", () => resolveConfirm(true));
  $("confirm-cancel").addEventListener("click", () => resolveConfirm(false));
  $("confirm-backdrop").addEventListener("click", () => resolveConfirm(false));

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (confirmResolver) resolveConfirm(false);
      else if (!$("modal").classList.contains("hidden")) closeModal();
    }
    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const targetId = state.view === "teams" ? "team-search" : state.view === "history" ? "history-search" : state.view === "battle" ? "pick-search" : null;
      if (targetId) {
        event.preventDefault();
        $(targetId)?.focus();
      }
    }
  });
  window.addEventListener("hashchange", () => {
    const hash = location.hash.replace("#", "");
    if (VIEW_META[hash] && hash !== state.view) setView(hash);
  });
}

/* ---------------- init ---------------- */
async function init() {
  applyTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  uploadIdleUi();
  bindEvents();
  try {
    await loadStatus();
    await Promise.all([loadTeams(), loadMaps(), loadInsights()]);
    await loadActive();
    await loadLatest();
    await loadHistory();
    const hash = location.hash.replace("#", "");
    setView(VIEW_META[hash] ? hash : "dashboard");
    state.historyLoaded = true;
    renderDashboard();
    syncBattleControls();
  } catch (error) {
    $("platform-badge").classList.add("bad");
    $("platform-badge").querySelector("span:last-child").textContent = "加载失败";
    toast(error.message, "bad");
  }
}

async function loadMaps() {
  state.maps = await api("/api/maps");
  state.selectedMaps = new Set([...state.selectedMaps].filter((name) => state.maps.some((map) => map.name === name)));
  renderHeroArena();
  renderMaps();
  renderDashboard();
  updateLaunchSummary();
}

init();
