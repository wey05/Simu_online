const state = {
  status: null,
  teams: [],
  maps: [],
  selectedTeams: new Set(),
  selectedMaps: new Set(),
  currentJob: null,
  pollTimer: null,
  historyTimer: null,
  lastResult: null,
  showDetails: false,
};

const $ = (id) => document.getElementById(id);
const api = async (path, opts = {}) => {
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.ok === false) {
    throw new Error(data.error || `HTTP ${r.status}`);
  }
  return data;
};

const fmt = (v, digits = 2) => (v === undefined || v === null || Number.isNaN(v))
  ? "-" : Number(v).toFixed(digits);
const pct = (v) => `${fmt(v, 2)}%`;

function setMsg(id, text, ok = null) {
  const el = $(id);
  el.textContent = text || "";
  el.classList.remove("ok", "bad");
  if (ok === true) el.classList.add("ok");
  if (ok === false) el.classList.add("bad");
}

/* ---------------- status / teams / maps ---------------- */
async function loadStatus() {
  const data = await api("/api/status");
  state.status = data;
  const el = $("platform-status");
  if (data.platform_found) {
    el.textContent = `平台就绪 · ${data.platform}`;
    el.classList.add("ok");
  } else {
    el.textContent = "未找到平台，请设置 SIMU_PLATFORM";
    el.classList.add("bad");
  }
  $("workers").max = data.max_workers;
  $("workers").value = data.default_workers;
  $("games").value = String(data.default_games);
  state.selectedMaps = new Set(data.default_maps);
}

async function loadTeams() {
  state.teams = await api("/api/teams");
  const valid = new Set(state.teams.map(t => t.id));
  for (const id of [...state.selectedTeams]) {
    if (!valid.has(id)) state.selectedTeams.delete(id);
  }
  renderTeams();
}

function renderTeams() {
  const grid = $("team-grid");
  grid.innerHTML = "";
  $("team-count").textContent = `${state.teams.length} 支队伍（内置 + 上传）`;
  for (const t of state.teams) {
    const card = document.createElement("div");
    card.className = "team-card";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = t.name;
    const badge = document.createElement("span");
    badge.className = "badge" + (t.builtin ? "" : " upload");
    badge.textContent = t.builtin ? "内置 · 第八轮" : "上传";
    const desc = document.createElement("div");
    desc.className = "desc";
    desc.textContent = t.description || t.agent;
    card.append(name, badge, desc);
    if (!t.builtin) {
      const actions = document.createElement("div");
      actions.className = "actions";
      const del = document.createElement("button");
      del.className = "del";
      del.textContent = "删除";
      del.onclick = () => deleteTeam(t);
      actions.append(del);
      card.append(actions);
    }
    grid.append(card);
  }
  renderPickGrid();
}

function renderPickGrid() {
  const grid = $("pick-grid");
  grid.innerHTML = "";
  for (const t of state.teams) {
    const label = document.createElement("label");
    label.className = "pick" + (state.selectedTeams.has(t.id) ? " active" : "");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = state.selectedTeams.has(t.id);
    cb.onchange = () => {
      if (cb.checked) state.selectedTeams.add(t.id);
      else state.selectedTeams.delete(t.id);
      label.classList.toggle("active", cb.checked);
      updateSelectedCount();
    };
    const name = document.createElement("span");
    name.textContent = t.name;
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = t.builtin ? "内置" : "上传";
    label.append(cb, name, tag);
    grid.append(label);
  }
  updateSelectedCount();
}

function updateSelectedCount() {
  $("selected-count").textContent = `已选 ${state.selectedTeams.size} 队`;
}

async function renderMaps() {
  state.maps = await api("/api/maps");
  const grid = $("map-grid");
  grid.innerHTML = "";
  for (const m of state.maps) {
    const chip = document.createElement("div");
    chip.className = "map-chip" + (state.selectedMaps.has(m.name) ? " active" : "");
    chip.textContent = `${m.name} · ${m.size}×${m.size}`;
    chip.onclick = () => {
      if (state.selectedMaps.has(m.name)) state.selectedMaps.delete(m.name);
      else state.selectedMaps.add(m.name);
      chip.classList.toggle("active", state.selectedMaps.has(m.name));
    };
    grid.append(chip);
  }
}

/* ---------------- upload / delete ---------------- */
async function uploadTeam() {
  const file = $("upload-file").files[0];
  if (!file) return setMsg("upload-msg", "先选一个压缩包", false);
  const fd = new FormData();
  fd.append("file", file);
  fd.append("name", $("upload-name").value.trim());
  setMsg("upload-msg", "上传并校验中…");
  $("upload-btn").disabled = true;
  try {
    const data = await api("/api/teams/upload", { method: "POST", body: fd });
    setMsg("upload-msg", `已添加：${data.team.name}（${data.team.id}）`, true);
    $("upload-file").value = "";
    $("upload-name").value = "";
    await loadTeams();
    state.selectedTeams.add(data.team.id);
    renderPickGrid();
  } catch (e) {
    setMsg("upload-msg", e.message, false);
  } finally {
    $("upload-btn").disabled = false;
  }
}

async function deleteTeam(t) {
  if (!confirm(`删除上传队伍「${t.name}」？`)) return;
  try {
    await api(`/api/teams/${encodeURIComponent(t.id)}`, { method: "DELETE" });
    state.selectedTeams.delete(t.id);
    await loadTeams();
  } catch (e) {
    alert(e.message);
  }
}

/* ---------------- jobs ---------------- */
async function startJob() {
  const mode = $("mode").value;
  const teamIds = [...state.selectedTeams];
  const maps = [...state.selectedMaps];
  if (teamIds.length < 2) return setMsg("start-msg", "至少选择 2 支队伍", false);
  if (mode === "single" && teamIds.length !== 2) {
    return setMsg("start-msg", "单挑模式必须恰好选择 2 支队伍", false);
  }
  if (!maps.length) return setMsg("start-msg", "至少选择 1 张地图", false);
  const payload = {
    mode,
    team_ids: teamIds,
    maps,
    games_per_side: Number($("games").value),
    workers: Number($("workers").value),
    side_mode: $("side-mode").value,
    ranking: $("ranking").value,
    timeout: Number($("timeout").value),
    shuffle: $("shuffle").checked,
    seed: Number($("seed").value),
  };
  setMsg("start-msg", "创建任务…");
  $("start-btn").disabled = true;
  try {
    const data = await api("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setMsg("start-msg", `任务已创建：${data.job.id}（排队/运行中）`, true);
    state.currentJob = data.job;
    renderJob(data.job);
    startPolling(data.job.id);
    loadHistory();
  } catch (e) {
    setMsg("start-msg", e.message, false);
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
      renderResult(job);
      loadHistory();
    } else if (job.status === "error") {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
      loadHistory();
    }
  } catch (e) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function renderJob(job) {
  $("job-id").textContent = job.id || "";
  const st = job.status || "?";
  const label = { queued: "排队中", running: "运行中", done: "完成", error: "失败" }[st] || st;
  $("job-status").textContent = `${label} · ${job.done_legs || 0}/${job.total_legs || 0} legs`;
  $("progress-bar").style.width = `${job.progress || 0}%`;
  const names = (job.team_ids || []).map(id => {
    const t = state.teams.find(x => x.id === id);
    return t ? t.name : id;
  });
  const parts = [
    `赛制 ${job.mode === "single" ? "单挑" : "循环赛"}`,
    `队伍 ${names.join(" / ")}`,
    `地图 ${(job.maps || []).join(", ")}`,
    `每边 ${job.games_per_side} 局/图`,
    `并发 ${job.workers}`,
    `红蓝 ${({ both: "都打", red: "只红", blue: "只蓝" })[job.side_mode] || job.side_mode}`,
    `排序 ${({ winrate: "胜率", points: "积分", avg_points: "场均分" })[job.ranking] || job.ranking}`,
  ];
  if (job.error) parts.push(`错误 ${job.error}`);
  $("job-meta").textContent = parts.join(" · ");
}

function renderResult(job) {
  const res = job.result;
  if (!res) return;
  state.lastResult = res;
  $("export-csv").disabled = false;
  $("toggle-maps").disabled = false;
  $("result-summary").innerHTML = "";
  const items = [
    ["赛制", res.mode === "single" ? "单挑" : "循环赛"],
    ["地图", res.maps.join(", ")],
    ["总局数", res.games_total],
    ["每边局数/图", res.games_per_side],
    ["排序", { winrate: "胜率", points: "积分", avg_points: "场均分" }[res.ranking]],
    ["异常 leg", res.bad_legs],
    ["对局类型", Object.entries(res.kinds || {}).map(([k, v]) => `${k}:${v}`).join(" ")],
  ];
  for (const [k, v] of items) {
    const span = document.createElement("span");
    span.innerHTML = `${k} <b>${v}</b>`;
    $("result-summary").append(span);
  }
  renderRankTable(res);
  renderMapTable(res);
  renderPairTable(res);
  const show = state.showDetails;
  $("map-detail").classList.toggle("hidden", !show);
  $("pair-detail").classList.toggle("hidden", !show);
  $("toggle-maps").textContent = show ? "收起明细" : "分图明细";
}

function renderRankTable(res) {
  const tbody = document.querySelector("#rank-table tbody");
  tbody.innerHTML = "";
  for (const r of res.rows) {
    const tr = document.createElement("tr");
    const cells = [
      r.rank, r.name, r.games, r.w, r.l, r.d, pct(r.winrate), r.points,
      fmt(r.avg_points, 3), fmt(r.avg_steps, 1), fmt(r.avg_time, 2),
      fmt(r.avg_fps, 1), r.bad_legs,
    ];
    for (const v of cells) {
      const td = document.createElement("td");
      td.textContent = v;
      tr.append(td);
    }
    tbody.append(tr);
  }
}

function renderMapTable(res) {
  const head = $("map-head");
  head.innerHTML = "";
  const thTeam = document.createElement("th");
  thTeam.textContent = "队伍";
  head.append(thTeam);
  for (const m of res.maps) {
    const th = document.createElement("th");
    th.textContent = m;
    head.append(th);
  }
  const tbody = document.querySelector("#map-table tbody");
  tbody.innerHTML = "";
  for (const r of res.rows) {
    const tr = document.createElement("tr");
    const tdName = document.createElement("td");
    tdName.textContent = r.name;
    tr.append(tdName);
    for (const m of res.maps) {
      const td = document.createElement("td");
      const pm = r.per_map[m];
      td.textContent = pm ? `${pct(pm.winrate)} (${pm.w}/${pm.games})` : "-";
      tr.append(td);
    }
    tbody.append(tr);
  }
}

function renderPairTable(res) {
  const tbody = document.querySelector("#pair-table tbody");
  tbody.innerHTML = "";
  const names = Object.fromEntries(res.rows.map(r => [r.id, r.name]));
  for (const p of res.pairs) {
    const tr = document.createElement("tr");
    const cells = [names[p.a] || p.a, names[p.b] || p.b, p.games, p.a_wins, p.b_wins, p.draws];
    for (const v of cells) {
      const td = document.createElement("td");
      td.textContent = v;
      tr.append(td);
    }
    tbody.append(tr);
  }
}

async function loadHistory() {
  try {
    const jobs = await api("/api/jobs");
    const box = $("history-list");
    box.innerHTML = "";
    if (!jobs.length) {
      const empty = document.createElement("div");
      empty.className = "muted";
      empty.textContent = "还没有任务";
      box.append(empty);
      return;
    }
    for (const j of jobs) {
      const item = document.createElement("div");
      item.className = "history-item";
      const left = document.createElement("div");
      left.className = "left";
      const title = document.createElement("div");
      title.textContent = `${j.mode === "single" ? "单挑" : "循环赛"} · ${(j.teams || []).join(" / ")}`;
      const id = document.createElement("div");
      id.className = "id";
      id.textContent = `${j.id} · ${(j.maps || []).join(", ")} · ${j.games_per_side} 局/边`;
      left.append(title, id);
      const stateEl = document.createElement("div");
      stateEl.className = "state " + j.status;
      stateEl.textContent = `${({ queued: "排队", running: "运行中", done: "完成", error: "失败" })[j.status] || j.status} · ${j.done_legs || 0}/${j.total_legs || 0}`;
      item.append(left, stateEl);
      item.onclick = async () => {
        const data = await api(`/api/jobs/${encodeURIComponent(j.id)}`);
        state.currentJob = data.job;
        renderJob(data.job);
        if (data.job.result) renderResult(data.job);
        if (["queued", "running"].includes(data.job.status)) startPolling(j.id);
      };
      box.append(item);
    }
  } catch (e) { /* ignore */ }
}

/* ---------------- init / events ---------------- */
async function init() {
  try {
    await loadStatus();
    await Promise.all([loadTeams(), renderMaps()]);
    await loadHistory();
    const jobs = await api("/api/jobs");
    const active = jobs.find(j => ["queued", "running"].includes(j.status));
    if (active) {
      const data = await api(`/api/jobs/${encodeURIComponent(active.id)}`);
      state.currentJob = data.job;
      renderJob(data.job);
      startPolling(active.id);
    } else {
      const done = jobs.find(j => j.status === "done");
      if (done) {
        const data = await api(`/api/jobs/${encodeURIComponent(done.id)}`);
        state.currentJob = data.job;
        renderJob(data.job);
        renderResult(data.job);
      }
    }
  } catch (e) {
    $("platform-status").textContent = e.message;
    $("platform-status").classList.add("bad");
  }
  if (state.historyTimer) clearInterval(state.historyTimer);
  state.historyTimer = setInterval(loadHistory, 5000);
}

$("upload-btn").onclick = uploadTeam;
$("start-btn").onclick = startJob;
$("teams-all").onclick = () => {
  state.selectedTeams = new Set(state.teams.map(t => t.id));
  renderPickGrid();
};
$("teams-none").onclick = () => {
  state.selectedTeams.clear();
  renderPickGrid();
};
$("maps-all").onclick = () => {
  state.selectedMaps = new Set(state.maps.map(m => m.name));
  renderMaps();
};
$("maps-none").onclick = () => {
  state.selectedMaps.clear();
  renderMaps();
};
$("toggle-maps").onclick = () => {
  state.showDetails = !state.showDetails;
  $("map-detail").classList.toggle("hidden", !state.showDetails);
  $("pair-detail").classList.toggle("hidden", !state.showDetails);
  $("toggle-maps").textContent = state.showDetails ? "收起明细" : "分图明细";
};
$("export-csv").onclick = () => {
  if (state.currentJob && state.currentJob.result) {
    window.location = `/api/jobs/${encodeURIComponent(state.currentJob.id)}/csv`;
  }
};

init();
