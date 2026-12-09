const state = {
  status: null,
  teams: [],
  maps: [],
  selectedTeams: new Set(),
  selectedMaps: new Set(),
  currentJob: null,
  latestResult: null,
  latestJob: null,
  pollTimer: null,
  view: "dashboard",
  activeTab: "rank",
  modalTeamId: null,
  teamSearch: "",
  pickSearch: "",
  mode: "round_robin",
  games: 5,
  side: "both",
  historyPage: 0,
  historyPageSize: 15,
  historyTotal: 0,
  historyQuery: "",
  historyStatus: "",
  historyLoading: false,
  selectedJobs: new Set(),
};

const $ = (id) => document.getElementById(id);
const api = async (path, opts = {}) => {
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.ok === false) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
};
const fmt = (v, d = 2) => (v === undefined || v === null || Number.isNaN(v)) ? "-" : Number(v).toFixed(d);
const pct = (v) => `${fmt(v, 2)}%`;
const esc = (s) => String(s ?? "");

const VIEW_META = {
  dashboard: ["概览", "今天想测哪一队？"],
  teams: ["队伍", "内置强队 + 你的上传"],
  battle: ["对战", "选赛制、地图和并发，然后开跑"],
  results: ["评测详情", "总排名、分图胜率、对阵明细"],
  history: ["历史", "搜索、筛选、分页管理每一次评测"],
};

/* ---------------- toast / modal ---------------- */
let toastTimer = null;
function toast(text, kind = "ok") {
  const el = $("toast");
  el.textContent = text;
  el.className = `toast ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 3200);
}
function openRename(team, title = "给队伍取个名字") {
  state.modalTeamId = team.id;
  $("modal-title").textContent = title;
  $("modal-hint").textContent = team.builtin ? "内置队伍不可重命名" : "上传后可以随时重命名。";
  $("modal-input").value = team.name;
  $("modal").classList.remove("hidden");
  setTimeout(() => $("modal-input").focus(), 30);
}
function closeModal() {
  $("modal").classList.add("hidden");
  state.modalTeamId = null;
}
async function saveRename() {
  const team = state.teams.find(t => t.id === state.modalTeamId);
  if (!team) return closeModal();
  const name = $("modal-input").value.trim();
  if (!name) return toast("名字不能为空", "bad");
  try {
    await api(`/api/teams/${encodeURIComponent(team.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    closeModal();
    await loadTeams();
    toast(`已重命名为「${name}」`);
  } catch (e) {
    toast(e.message, "bad");
  }
}

/* ---------------- router ---------------- */
function setView(view) {
  if (!VIEW_META[view]) view = "dashboard";
  state.view = view;
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  $(`view-${view}`)?.classList.add("active");
  const navView = view === "results" ? "history" : view;
  document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === navView));
  $("page-title").textContent = VIEW_META[view][0];
  $("page-subtitle").textContent = VIEW_META[view][1];
  if (location.hash !== `#${view}`) history.replaceState(null, "", `#${view}`);
  if (view === "dashboard") renderDashboard();
  if (view === "teams") renderTeams();
  if (view === "battle") renderBattle();
  if (view === "results") renderResultView();
  if (view === "history") {
    renderHistory();
    if (state.historyLoaded) loadHistory();
  }
}

/* ---------------- status ---------------- */
async function loadStatus() {
  const data = await api("/api/status");
  state.status = data;
  const badge = $("platform-badge");
  if (data.platform_found) {
    badge.classList.add("ok");
    badge.querySelector("span:last-child").textContent = "平台就绪";
  } else {
    badge.classList.add("bad");
    badge.querySelector("span:last-child").textContent = "未找到平台";
  }
  $("workers").max = data.max_workers;
  $("workers").value = data.default_workers;
  $("workers-value").textContent = data.default_workers;
  state.games = Number(data.default_games || 5);
  document.querySelectorAll("#games-seg .seg").forEach(b =>
    b.classList.toggle("active", Number(b.dataset.games) === state.games));
  state.selectedMaps = new Set(data.default_maps || []);
}

/* ---------------- teams ---------------- */
async function loadTeams() {
  state.teams = await api("/api/teams");
  const valid = new Set(state.teams.map(t => t.id));
  for (const id of [...state.selectedTeams]) if (!valid.has(id)) state.selectedTeams.delete(id);
  renderTeams();
  renderDashboard();
}

function avatarStyle(name) {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `background:linear-gradient(145deg,hsl(${h},72%,56%),hsl(${(h + 42) % 360},68%,46%))`;
}

function teamCard(t, uploaded = false) {
  const card = document.createElement("div");
  card.className = "team-card" + (uploaded ? " uploaded" : "");
  const av = document.createElement("div");
  av.className = "avatar";
  av.style.cssText = avatarStyle(t.name);
  av.textContent = (t.name || "?").slice(0, 1);
  const info = document.createElement("div");
  info.className = "team-info";
  const name = document.createElement("div");
  name.className = "name";
  name.textContent = t.name;
  const desc = document.createElement("div");
  desc.className = "desc";
  desc.textContent = t.description || t.agent;
  info.append(name, desc);
  card.append(av, info);
  const actions = document.createElement("div");
  actions.className = "actions";
  const download = document.createElement("button");
  download.className = "icon-btn";
  download.textContent = "下载";
  download.title = "打包下载这支队伍的代码和资源";
  download.onclick = (e) => {
    e.stopPropagation();
    window.location = `/api/teams/${encodeURIComponent(t.id)}/download`;
  };
  actions.append(download);
  if (uploaded) {
    const rename = document.createElement("button");
    rename.className = "icon-btn";
    rename.textContent = "重命名";
    rename.onclick = (e) => { e.stopPropagation(); openRename(t); };
    const del = document.createElement("button");
    del.className = "icon-btn danger";
    del.textContent = "删除";
    del.onclick = (e) => { e.stopPropagation(); deleteTeam(t); };
    actions.append(rename, del);
  }
  card.append(actions);
  return card;
}

function renderTeams() {
  const q = state.teamSearch.trim().toLowerCase();
  const match = (t) => !q || t.name.toLowerCase().includes(q) || (t.description || "").toLowerCase().includes(q);
  const builtin = state.teams.filter(t => t.builtin && match(t));
  const uploaded = state.teams.filter(t => !t.builtin && match(t));
  $("builtin-count").textContent = `${state.teams.filter(t => t.builtin).length} 支`;
  $("uploaded-count").textContent = `${state.teams.filter(t => !t.builtin).length} 支`;
  const bg = $("builtin-grid");
  bg.innerHTML = "";
  builtin.forEach(t => bg.append(teamCard(t, false)));
  const ug = $("upload-grid");
  ug.innerHTML = "";
  uploaded.forEach(t => ug.append(teamCard(t, true)));
  $("upload-empty").classList.toggle("hidden", uploaded.length > 0 || !!q);
  renderPickGrid();
}

async function deleteTeam(t) {
  if (!confirm(`删除上传队伍「${t.name}」？`)) return;
  try {
    await api(`/api/teams/${encodeURIComponent(t.id)}`, { method: "DELETE" });
    state.selectedTeams.delete(t.id);
    await loadTeams();
    toast("已删除");
  } catch (e) {
    toast(e.message, "bad");
  }
}

function setUploadProgress(pct, text, indeterminate = false) {
  const box = $("upload-progress");
  const bar = $("upload-progress-bar");
  box.classList.remove("hidden");
  box.classList.toggle("indeterminate", indeterminate);
  if (!indeterminate) bar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  $("upload-progress-text").textContent = text || "";
}

function uploadFile(file) {
  if (!file) {
    $("upload-msg").textContent = "先选一个 agent.py 或压缩包";
    $("upload-msg").className = "msg bad";
    return;
  }
  $("upload-btn").disabled = true;
  $("upload-msg").textContent = "";
  $("upload-msg").className = "msg";
  const fd = new FormData();
  fd.append("file", file);
  fd.append("name", $("upload-name").value.trim());
  const hadName = !!$("upload-name").value.trim();
  setUploadProgress(0, "上传 0%");
  const xhr = new XMLHttpRequest();
  xhr.open("POST", "/api/teams/upload");
  xhr.upload.onprogress = (e) => {
    if (!e.lengthComputable) return;
    const pct = e.loaded / e.total * 100;
    setUploadProgress(pct, `上传 ${pct.toFixed(0)}%`);
  };
  xhr.upload.onload = () => {
    setUploadProgress(100, "服务器校验中…", true);
  };
  xhr.onerror = () => {
    $("upload-msg").textContent = "网络错误";
    $("upload-msg").className = "msg bad";
    $("upload-progress").classList.add("hidden");
    $("upload-btn").disabled = false;
  };
  xhr.onload = async () => {
    let data = {};
    try { data = JSON.parse(xhr.responseText || "{}"); } catch (e) {}
    if (xhr.status < 200 || xhr.status >= 300 || data.ok === false) {
      const msg = data.error || `HTTP ${xhr.status}`;
      $("upload-msg").textContent = msg;
      $("upload-msg").className = "msg bad";
      $("upload-progress").classList.add("hidden");
      $("upload-btn").disabled = false;
      toast("上传失败", "bad");
      return;
    }
    setUploadProgress(100, "完成");
    $("upload-msg").textContent = `已添加：${data.team.name}`;
    $("upload-msg").className = "msg ok";
    $("upload-file").value = "";
    $("upload-name").value = "";
    await loadTeams();
    state.selectedTeams.add(data.team.id);
    renderPickGrid();
    if (!hadName) openRename(data.team, "给新队伍取个名字");
    else toast(`已上传「${data.team.name}」`);
    $("upload-btn").disabled = false;
    setTimeout(() => $("upload-progress").classList.add("hidden"), 900);
  };
  xhr.send(fd);
}

/* ---------------- maps ---------------- */
async function loadMaps() {
  state.maps = await api("/api/maps");
  renderMaps();
}
function renderMaps() {
  const grid = $("maps-grid");
  grid.innerHTML = "";
  for (const m of state.maps) {
    const el = document.createElement("div");
    el.className = "map-option" + (state.selectedMaps.has(m.name) ? " active" : "");
    el.innerHTML = `<span class="mname">${esc(m.name)}</span><span class="msize">${m.size}×${m.size}</span>`;
    el.onclick = () => {
      if (state.selectedMaps.has(m.name)) state.selectedMaps.delete(m.name);
      else state.selectedMaps.add(m.name);
      el.classList.toggle("active", state.selectedMaps.has(m.name));
      updateLaunchSummary();
    };
    grid.append(el);
  }
  updateLaunchSummary();
}

/* ---------------- pick grid / battle ---------------- */
function renderPickGrid() {
  const grid = $("pick-grid");
  grid.innerHTML = "";
  const q = state.pickSearch.trim().toLowerCase();
  const visible = state.teams.filter(t => !q || t.name.toLowerCase().includes(q));
  for (const t of visible) {
    const label = document.createElement("label");
    label.className = "pick" + (state.selectedTeams.has(t.id) ? " active" : "");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = state.selectedTeams.has(t.id);
    cb.onchange = () => {
      if (cb.checked) state.selectedTeams.add(t.id);
      else state.selectedTeams.delete(t.id);
      label.classList.toggle("active", cb.checked);
      updateLaunchSummary();
    };
    const av = document.createElement("span");
    av.className = "avatar";
    av.style.cssText = avatarStyle(t.name) + ";width:22px;height:22px;flex:0 0 22px;border-radius:7px;font-size:10px";
    av.textContent = (t.name || "?").slice(0, 1);
    const name = document.createElement("span");
    name.textContent = t.name;
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = t.builtin ? "内置" : "上传";
    label.append(cb, av, name, tag);
    grid.append(label);
  }
  updateLaunchSummary();
}

function renderBattle() {
  renderMaps();
  renderPickGrid();
  $("workers-value").textContent = $("workers").value;
}

function updateLaunchSummary() {
  const n = state.selectedTeams.size;
  const m = state.selectedMaps.size;
  const pairs = state.mode === "single" ? (n === 2 ? 1 : 0) : n * (n - 1) / 2;
  const legsPerPairMap = state.side === "both" ? 2 : 1;
  const legs = pairs * m * legsPerPairMap;
  const games = legs * state.games;
  $("selected-count").textContent = `已选 ${n} 队`;
  if (n < 2) $("launch-summary").textContent = "至少选择 2 支队伍。";
  else if (state.mode === "single" && n !== 2) $("launch-summary").textContent = "单挑模式需要恰好 2 支队伍。";
  else if (!m) $("launch-summary").textContent = "至少选择 1 张地图。";
  else $("launch-summary").textContent = `${n} 队 · ${m} 图 · ${pairs} 对 · ${legs} legs · 约 ${games} 局 · ${$("workers").value} 并发`;
}

/* ---------------- jobs ---------------- */
async function startJob() {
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
    workers: Number($("workers").value),
    side_mode: state.side,
    ranking: $("ranking").value,
    timeout: Number($("timeout").value),
    shuffle: $("shuffle").checked,
    seed: Number($("seed").value),
  };
  $("start-btn").disabled = true;
  $("start-msg").textContent = "创建任务…";
  try {
    const data = await api("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    state.currentJob = data.job;
    $("start-msg").textContent = "";
    renderJob(data.job);
    startPolling(data.job.id);
    setView("battle");
    loadHistory();
  } catch (e) {
    $("start-msg").textContent = e.message;
    toast(e.message, "bad");
  } finally {
    $("start-btn").disabled = false;
  }
}

function startPolling(jobId) {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = setInterval(() => pollJob(jobId), 1000);
  pollJob(jobId);
}

async function pollJob(jobId) {
  try {
    const data = await api(`/api/jobs/${encodeURIComponent(jobId)}`);
    const job = data.job;
    state.currentJob = job;
    renderJob(job);
    if (job.status === "done") {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
      state.latestResult = job.result;
      state.latestJob = job;
      renderResult(job);
      renderDashboard();
      loadHistory();
      setView("results");
      toast("评测完成，排名已生成");
    } else if (job.status === "error") {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
      renderDashboard();
      loadHistory();
      toast("任务失败：" + (job.error || "unknown"), "bad");
    }
  } catch (e) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function renderJob(job) {
  const pill = $("active-job-pill");
  const st = job.status || "?";
  const label = ({ queued: "排队中", running: "运行中", done: "已完成", error: "失败" })[st] || st;
  pill.classList.remove("hidden", "done", "error");
  if (st === "done") pill.classList.add("done");
  if (st === "error") pill.classList.add("error");
  $("active-job-text").textContent = `${label} · ${job.done_legs || 0}/${job.total_legs || 0}`;
  pill.onclick = () => setView("results");

  const card = $("battle-job");
  card.classList.toggle("hidden", !job);
  if (!job) return;
  $("battle-job-title").textContent = label;
  $("battle-job-id").textContent = job.id || "";
  const sp = $("battle-job-state");
  sp.className = "state-pill " + (st === "done" ? "done" : st === "error" ? "error" : "");
  sp.textContent = label;
  $("battle-progress").style.width = `${job.progress || 0}%`;
  const names = (job.team_ids || []).map(id => (state.teams.find(t => t.id === id) || {}).name || id);
  const parts = [
    job.mode === "single" ? "单挑" : "循环赛",
    names.join(" / "),
    (job.maps || []).join(", "),
    `每边 ${job.games_per_side} 局/图`,
    `并发 ${job.workers}`,
    ({ both: "红蓝都打", red: "只打红", blue: "只打蓝" })[job.side_mode] || job.side_mode,
  ];
  if (job.error) parts.push("错误 " + job.error);
  $("battle-job-meta").textContent = parts.join(" · ");
}

/* ---------------- results ---------------- */
function renderResultView() {
  if (!state.currentJob?.result) {
    $("result-empty").classList.remove("hidden");
    $("result-content").classList.add("hidden");
    return;
  }
  renderResult(state.currentJob);
}

function renderResult(job) {
  const res = job.result;
  if (!res) return;
  state.latestResult = res;
  state.latestJob = job;
  $("result-empty").classList.add("hidden");
  $("result-content").classList.remove("hidden");
  $("result-title-text").textContent = `${res.mode === "single" ? "单挑" : "循环赛"} · ${res.maps.length} 图 · ${res.games_total} 局`;
  $("result-subtitle").textContent = `排序：${({ winrate: "胜率", points: "积分", avg_points: "场均分" })[res.ranking]} · 每边 ${res.games_per_side} 局/图 · 并发 ${job.workers || "-"} · ${({ both: "红蓝都打", red: "只打红", blue: "只打蓝" })[job.side_mode] || ""}`;
  const summary = [
    ["地图", res.maps.join(", ")],
    ["总局数", res.games_total],
    ["异常 leg", res.bad_legs],
    ["对局类型", Object.entries(res.kinds || {}).map(([k, v]) => `${k}:${v}`).join(" ")],
  ];
  $("result-summary").innerHTML = summary.map(([k, v]) => `<span>${k} <b>${esc(v)}</b></span>`).join("");

  const top = res.rows.slice(0, 3);
  $("podium").innerHTML = top.map((r, i) => `
    <div class="podium-card ${["first", "second", "third"][i]}">
      <div class="podium-medal">${i + 1}</div>
      <div><div class="podium-name">${esc(r.name)}</div>
      <div class="podium-rate"><b>${pct(r.winrate)}</b> · ${r.points} 分</div></div>
    </div>`).join("");

  $("rank-body").innerHTML = res.rows.map(r => `
    <tr>
      <td>${r.rank}</td><td>${esc(r.name)}</td><td>${r.games}</td>
      <td>${r.w}</td><td>${r.l}</td><td>${r.d}</td><td>${pct(r.winrate)}</td>
      <td>${r.points}</td><td>${fmt(r.avg_points, 3)}</td>
      <td>${fmt(r.avg_steps, 1)}</td><td>${fmt(r.avg_time, 2)}</td>
      <td>${fmt(r.avg_fps, 1)}</td><td>${r.bad_legs}</td>
    </tr>`).join("");

  $("map-head").innerHTML = `<th>队伍</th>` + res.maps.map(m => `<th>${esc(m)}</th>`).join("");
  $("map-body").innerHTML = res.rows.map(r => `
    <tr><td>${esc(r.name)}</td>${res.maps.map(m => {
      const pm = r.per_map[m];
      return `<td>${pm ? `${pct(pm.winrate)} (${pm.w}/${pm.games})` : "-"}</td>`;
    }).join("")}</tr>`).join("");

  renderMatchupCards(res);

  $("export-csv").onclick = () => {
    if (state.latestJob) window.location = `/api/jobs/${encodeURIComponent(state.latestJob.id)}/csv`;
  };
  setTab(state.activeTab);
}

function teamColor(name) {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h}, 62%, 48%)`;
}

function renderMatchupCards(res) {
  const box = $("matchup-grid");
  box.innerHTML = "";
  const byTeam = new Map();
  for (const row of res.rows) byTeam.set(row.id, { row, opponents: [] });
  for (const p of res.pairs) {
    if (byTeam.has(p.a)) {
      byTeam.get(p.a).opponents.push({
        id: p.b, wins: p.a_wins, losses: p.b_wins, draws: p.draws, games: p.games,
      });
    }
    if (byTeam.has(p.b)) {
      byTeam.get(p.b).opponents.push({
        id: p.a, wins: p.b_wins, losses: p.a_wins, draws: p.draws, games: p.games,
      });
    }
  }
  const rank = Object.fromEntries(res.rows.map(r => [r.id, r.rank]));
  const names = Object.fromEntries(res.rows.map(r => [r.id, r.name]));
  for (const row of res.rows) {
    const info = byTeam.get(row.id);
    const color = teamColor(row.name);
    const card = document.createElement("div");
    card.className = "matchup-card";
    card.style.setProperty("--team", color);
    const totalW = info.opponents.reduce((a, x) => a + x.wins, 0);
    const totalL = info.opponents.reduce((a, x) => a + x.losses, 0);
    const totalD = info.opponents.reduce((a, x) => a + x.draws, 0);
    const head = document.createElement("div");
    head.className = "matchup-head";
    head.innerHTML = `<span class="matchup-dot"></span>
      <span class="matchup-name">${esc(row.name)}</span>
      <span class="matchup-total">总 ${totalW}-${totalL}-${totalD}</span>`;
    card.append(head);
    info.opponents.sort((a, b) => (rank[a.id] || 99) - (rank[b.id] || 99));
    for (const o of info.opponents) {
      const rate = o.games ? o.wins / o.games * 100 : 0;
      const line = document.createElement("div");
      line.className = "matchup-row";
      line.innerHTML = `
        <div class="matchup-opp">对自己 ${esc(names[o.id] || o.id)}</div>
        <div class="matchup-score">${o.wins}W-${o.losses}L-${o.draws}D</div>
        <div class="matchup-rate">${pct(rate)}</div>
        <div class="matchup-bar"><i style="width:${rate.toFixed(1)}%"></i></div>`;
      card.append(line);
    }
    if (!info.opponents.length) {
      const empty = document.createElement("div");
      empty.className = "matchup-empty";
      empty.textContent = "没有可展示的对阵";
      card.append(empty);
    }
    box.append(card);
  }
}

function setTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll("#result-tabs .tab").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  ["rank", "map", "pair"].forEach(t => $(`tab-${t}`).classList.toggle("active", t === tab));
}

/* ---------------- dashboard / history ---------------- */
function renderDashboard() {
  const builtin = state.teams.filter(t => t.builtin).length;
  const uploaded = state.teams.filter(t => !t.builtin).length;
  $("stat-builtin").textContent = builtin || "-";
  $("stat-uploaded").textContent = uploaded || "0";
  $("stat-maps").textContent = state.maps.length || "-";
  const job = state.currentJob;
  $("stat-latest").textContent = job ? ({ queued: "排队", running: "运行中", done: "完成", error: "失败" })[job.status] || job.status : "—";
  $("stat-latest-sub").textContent = job ? `${job.mode === "single" ? "单挑" : "循环赛"} · ${job.done_legs || 0}/${job.total_legs || 0} legs` : "还没有任务";

  const res = state.latestResult;
  const box = $("latest-result");
  if (!res) {
    box.innerHTML = `<div class="empty" style="padding:22px"><div class="empty-icon">▤</div><p>还没有排名结果。</p></div>`;
    return;
  }
  box.innerHTML = res.rows.slice(0, 5).map((r, i) => `
    <div class="latest-row">
      <div class="medal g${Math.min(i + 1, 3)}">${i + 1}</div>
      <div class="name">${esc(r.name)}</div>
      <div class="rate">${pct(r.winrate)}</div>
      <div class="meta">${r.points} 分</div>
    </div>`).join("");
}

async function loadLatest() {
  try {
    const data = await api("/api/jobs?status=done&limit=1&offset=0");
    const item = data.items?.[0];
    if (!item) return;
    const detail = await api(`/api/jobs/${encodeURIComponent(item.id)}`);
    state.latestJob = detail.job;
    state.latestResult = detail.job.result;
    if (!state.currentJob) {
      state.currentJob = detail.job;
      renderJob(detail.job);
    }
    renderDashboard();
  } catch (e) { /* ignore */ }
}

async function loadActive() {
  try {
    for (const status of ("running", "queued")) {
      const data = await api(`/api/jobs?status=${status}&limit=1&offset=0`);
      const item = data.items?.[0];
      if (item) {
        const detail = await api(`/api/jobs/${encodeURIComponent(item.id)}`);
        state.currentJob = detail.job;
        renderJob(detail.job);
        startPolling(detail.job.id);
        return;
      }
    }
  } catch (e) { /* ignore */ }
}

async function loadHistory(showLoading = false) {
  if (showLoading) {
    $("history-list").innerHTML = `<div class="history-skeleton">${"<div class='skeleton-row'></div>".repeat(5)}</div>`;
  }
  state.historyLoading = true;
  try {
    const params = new URLSearchParams({
      limit: String(state.historyPageSize),
      offset: String(state.historyPage * state.historyPageSize),
      q: state.historyQuery,
      status: state.historyStatus,
    });
    const data = await api("/api/jobs?" + params.toString());
    state.historyJobs = data.items || [];
    state.historyTotal = data.total || 0;
    const ids = new Set(state.historyJobs.map(j => j.id));
    state.selectedJobs = new Set([...state.selectedJobs].filter(id => ids.has(id)));
    renderHistory();
  } catch (e) {
    $("history-list").innerHTML = `<div class="empty"><div class="empty-icon">!</div><p>${esc(e.message)}</p></div>`;
  } finally {
    state.historyLoading = false;
  }
}

function renderHistory() {
  const box = $("history-list");
  const jobs = state.historyJobs || [];
  const total = state.historyTotal || 0;
  const pages = Math.max(1, Math.ceil(total / state.historyPageSize));
  const start = state.historyPage * state.historyPageSize;
  $("history-total").textContent = total
    ? `共 ${total} 条 · 当前 ${start + 1}-${Math.min(start + jobs.length, total)}`
    : "0 条";
  $("history-page").textContent = `${state.historyPage + 1} / ${pages}`;
  $("history-prev").disabled = state.historyPage <= 0;
  $("history-next").disabled = state.historyPage >= pages - 1;
  $("history-delete-selected").disabled = state.selectedJobs.size === 0;

  if (!jobs.length) {
    box.innerHTML = `<div class="empty"><div class="empty-icon">◷</div><p>没有匹配的历史任务。</p></div>`;
    return;
  }
  box.innerHTML = "";
  for (const j of jobs) {
    const item = document.createElement("div");
    item.className = "history-item" + (state.selectedJobs.has(j.id) ? " selected" : "");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "h-check";
    check.checked = state.selectedJobs.has(j.id);
    check.onclick = (e) => e.stopPropagation();
    check.onchange = () => {
      if (check.checked) state.selectedJobs.add(j.id);
      else state.selectedJobs.delete(j.id);
      item.classList.toggle("selected", check.checked);
      $("history-delete-selected").disabled = state.selectedJobs.size === 0;
    };
    const main = document.createElement("div");
    main.className = "h-main";
    const title = document.createElement("div");
    title.className = "h-title";
    title.textContent = `${j.mode === "single" ? "单挑" : "循环赛"} · ${(j.teams || []).join(" / ")}`;
    const sub = document.createElement("div");
    sub.className = "h-sub";
    sub.textContent = `${j.id} · ${(j.maps || []).join(", ")} · ${j.games_per_side} 局/边 · 并发 ${j.workers}`;
    main.append(title, sub);
    const st = document.createElement("div");
    st.className = "h-state " + j.status;
    st.textContent = `${({ queued: "排队", running: "运行中", done: "完成", error: "失败" })[j.status] || j.status} · ${j.done_legs || 0}/${j.total_legs || 0}`;
    const actions = document.createElement("div");
    actions.className = "h-actions";
    const view = document.createElement("button");
    view.className = "h-view";
    view.textContent = "查看";
    view.onclick = (e) => { e.stopPropagation(); viewJob(j.id); };
    const del = document.createElement("button");
    del.className = "h-del";
    del.textContent = "删除";
    del.onclick = (e) => { e.stopPropagation(); deleteHistoryJob(j); };
    actions.append(view, del);
    item.append(check, main, st, actions);
    item.onclick = () => viewJob(j.id);
    box.append(item);
  }
}

async function viewJob(jobId) {
  try {
    const data = await api(`/api/jobs/${encodeURIComponent(jobId)}`);
    state.currentJob = data.job;
    renderJob(data.job);
    if (data.job.result) renderResult(data.job);
    setView("results");
    if (["queued", "running"].includes(data.job.status)) startPolling(jobId);
  } catch (e) {
    toast(e.message, "bad");
  }
}

async function deleteHistoryJob(job) {
  if (!confirm(`删除历史任务 ${job.id}？此操作不可恢复。`)) return;
  try {
    await api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: "DELETE" });
    state.selectedJobs.delete(job.id);
    if (state.currentJob?.id === job.id) {
      state.currentJob = null;
      state.latestJob = null;
      state.latestResult = null;
      renderDashboard();
    }
    await loadHistory();
    await loadLatest();
    toast("已删除历史任务");
  } catch (e) {
    toast(e.message, "bad");
  }
}

async function batchDeleteHistory() {
  const ids = [...state.selectedJobs];
  if (!ids.length) return;
  if (!confirm(`删除选中的 ${ids.length} 条历史任务？运行中的任务会被跳过。`)) return;
  try {
    const data = await api("/api/jobs/batch-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    state.selectedJobs.clear();
    if (state.currentJob && data.deleted.includes(state.currentJob.id)) {
      state.currentJob = null;
      state.latestJob = null;
      state.latestResult = null;
    }
    await loadHistory();
    await loadLatest();
    renderDashboard();
    const skipped = data.skipped?.length || 0;
    toast(`已删除 ${data.deleted.length} 条${skipped ? `，跳过 ${skipped} 条` : ""}`);
  } catch (e) {
    toast(e.message, "bad");
  }
}

/* ---------------- init / events ---------------- */
async function init() {
  try {
    await loadStatus();
    await Promise.all([loadTeams(), loadMaps()]);
    await loadActive();
    await loadLatest();
    await loadHistory();
    const hash = location.hash.replace("#", "");
    setView(VIEW_META[hash] ? hash : "dashboard");
    state.historyLoaded = true;
    if (!state.currentJob) renderDashboard();
  } catch (e) {
    $("platform-badge").classList.add("bad");
    $("platform-badge").querySelector("span:last-child").textContent = "加载失败";
    toast(e.message, "bad");
  }
}

document.querySelectorAll(".nav-item").forEach(b => b.onclick = () => setView(b.dataset.view));
document.querySelectorAll("[data-go]").forEach(b => b.onclick = () => setView(b.dataset.go));
$("quick-battle").onclick = () => setView("battle");
$("active-job-pill").onclick = () => setView("results");

document.querySelectorAll("#mode-seg .seg").forEach(b => b.onclick = () => {
  state.mode = b.dataset.mode;
  document.querySelectorAll("#mode-seg .seg").forEach(x => x.classList.toggle("active", x === b));
  updateLaunchSummary();
});
document.querySelectorAll("#games-seg .seg").forEach(b => b.onclick = () => {
  state.games = Number(b.dataset.games);
  document.querySelectorAll("#games-seg .seg").forEach(x => x.classList.toggle("active", x === b));
  updateLaunchSummary();
});
document.querySelectorAll("#side-seg .seg").forEach(b => b.onclick = () => {
  state.side = b.dataset.side;
  document.querySelectorAll("#side-seg .seg").forEach(x => x.classList.toggle("active", x === b));
  updateLaunchSummary();
});
$("workers").oninput = () => {
  $("workers-value").textContent = $("workers").value;
  updateLaunchSummary();
};
$("maps-all").onclick = () => { state.selectedMaps = new Set(state.maps.map(m => m.name)); renderMaps(); };
$("maps-none").onclick = () => { state.selectedMaps.clear(); renderMaps(); };
$("pick-all").onclick = () => { state.selectedTeams = new Set(state.teams.map(t => t.id)); renderPickGrid(); };
$("pick-none").onclick = () => { state.selectedTeams.clear(); renderPickGrid(); };
$("team-search").oninput = (e) => { state.teamSearch = e.target.value; renderTeams(); };
$("pick-search").oninput = (e) => { state.pickSearch = e.target.value; renderPickGrid(); };
$("start-btn").onclick = startJob;

$("upload-btn").onclick = () => uploadFile($("upload-file").files[0]);
$("upload-file").onchange = (e) => {
  if (e.target.files[0]) {
    $("upload-msg").textContent = `已选择：${e.target.files[0].name}`;
    $("upload-msg").className = "msg";
    $("upload-progress").classList.add("hidden");
  }
};
const dz = $("drop-zone");
dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("drag"); });
dz.addEventListener("dragleave", () => dz.classList.remove("drag"));
dz.addEventListener("drop", (e) => {
  e.preventDefault(); dz.classList.remove("drag");
  if (e.dataTransfer.files[0]) uploadFile(e.dataTransfer.files[0]);
});

$("back-history").onclick = () => setView("history");
$("history-refresh").onclick = () => loadHistory(true);
$("history-delete-selected").onclick = batchDeleteHistory;
$("history-prev").onclick = () => {
  if (state.historyPage > 0) { state.historyPage -= 1; loadHistory(true); }
};
$("history-next").onclick = () => {
  const pages = Math.max(1, Math.ceil(state.historyTotal / state.historyPageSize));
  if (state.historyPage + 1 < pages) { state.historyPage += 1; loadHistory(true); }
};
let historySearchTimer = null;
$("history-search").oninput = (e) => {
  state.historyQuery = e.target.value;
  clearTimeout(historySearchTimer);
  historySearchTimer = setTimeout(() => {
    state.historyPage = 0;
    loadHistory(true);
  }, 300);
};
$("history-status").onchange = (e) => {
  state.historyStatus = e.target.value;
  state.historyPage = 0;
  loadHistory(true);
};

$("modal-save").onclick = saveRename;
$("modal-cancel").onclick = closeModal;
document.querySelector("#modal .modal-backdrop").onclick = closeModal;
$("modal-input").addEventListener("keydown", (e) => { if (e.key === "Enter") saveRename(); });
document.querySelectorAll("#result-tabs .tab").forEach(b => b.onclick = () => setTab(b.dataset.tab));

window.addEventListener("hashchange", () => {
  const hash = location.hash.replace("#", "");
  if (VIEW_META[hash] && hash !== state.view) setView(hash);
});

init();
