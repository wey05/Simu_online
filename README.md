# simu_online

本地 3v3 坦克智能体评测擂台。浏览器里选队伍、选地图、选赛制和并发数，点一下就能跑官方引擎对局并出排名。

## 功能

- **现代化侧边栏界面**：概览 / 队伍 / 对战 / 排名 / 历史，一页一个主题，不再全部挤在一屏。
- **内置第八轮前 10 名**（`teams/builtin/01...10`），可直接参战。
- **上传队伍**：
  - 直接上传单个 `agent.py`；
  - 或上传 zip / rar / 7z / tar.gz（内部需有 `agent.py`，资源可一起打包）；
  - 上传时自动加载校验；上传后可以**重命名**，也可以删除；
  - 任意队伍（内置/上传）都可以在卡片上点「下载」，打包下载代码和资源。
- **赛制**
  - 单挑：2 队，红蓝都打（或只打一边）。
  - 循环赛：所有选中队伍两两打。
- **地图自由选**：默认图 24×24、2 张 16×16、3 张 24×24；全部勾选或只选部分。
- **并发可调**：1–24 个对局进程（本机建议 8–16）。
- **每边局数**：1/2/3/5/10/20 可选；默认 5（官方口径：每对每图 5 红 + 5 蓝）。
- **排序依据**：胜率优先（官方）、积分优先、场均得分优先。
- **红蓝模式**：红蓝都打 / 只打红 / 只打蓝。
- **结果维度**：总排名（前三领奖台）、分图胜率、按队伍分色的对阵卡片、平均步数/时长/帧率、异常 leg 数；可导出 CSV。
- **历史管理**：搜索、状态筛选、分页、单条删除、勾选批量删除；点击历史记录才进入「评测详情」，不再单独占一个排名导航。
- **上传反馈**：上传/校验有进度条和阶段提示（上传 % → 服务器校验中 → 完成）。
- **并发任务**：任务会排队，避免多个评测同时把 CPU 打满；单个任务内部按 `workers` 并发。

## 运行

要求：Python 3.10+，Flask；官方平台目录可用。

```bash
cd simu_online
python -m pip install -r requirements.txt
python app.py
```

打开 <http://127.0.0.1:8765>。

平台自动查找顺序：

1. 环境变量 `SIMU_PLATFORM`
2. `simu_online/platform/simulation_challenge`
3. `../train_pkg/platform/simulation_challenge`
4. `../platform/simulation_challenge`

如果都找不到，页面顶部会红字提示；把 `SIMU_PLATFORM` 指向你的 `simulation_challenge` 目录即可：

```bash
# Windows PowerShell
$env:SIMU_PLATFORM="D:\path\to\simulation_challenge"; python app.py

# Linux
SIMU_PLATFORM=/path/to/simulation_challenge python app.py
```

## 上传格式

**方式一：单个 `agent.py`**（最快）

- 直接把 `agent.py` 拖进上传区，或点选择文件。
- 只能带这一个文件；如果 agent 依赖同目录的模型/资源，请用压缩包。
- 上传后可在队伍卡片点「重命名」取名；上传时也可以先填名字。

**方式二：压缩包**（带资源）

```
my_team.zip
└── my_team/
    ├── agent.py
    ├── model.npz        # 可选
    └── ...
```

- 解压后会找 `agent.py`；嵌套一层/两层压缩包也会自动展开。
- 保留整个目录树，`agent.py` 的相对路径资源可用。
- 上传时会用平台 `src/core` 做一次 `Agent()` 加载校验；加载失败会拒绝并显示错误尾部。
- `.rar`/`.7z` 需要本机有 `tar`（Windows bsdtar 可读 rar）、`7z` 或 `unrar`；没有就上传 zip。

## 重命名

- 上传成功后，如果上传时没填名字，会自动弹出「给新队伍取个名字」。
- 也可以在「队伍」页，对任意上传队伍点「重命名」，随时改名。
- 接口：`PATCH /api/teams/<team_id>`，body `{"name":"新名字"}`。

## 评测口径

- 每对每图：A 红 `games_per_side` 局 + B 红 `games_per_side` 局。
- 胜 3 分、平 1 分、负 0 分。
- 崩溃/超时按官方规则判负；`异常 leg` 会单独计数。
- 默认 5 图全选时：每对 5 图 × 10 局 = 50 局，和官方测试口径一致。
- 排名默认按胜率，再按积分、场均得分。

## 目录

```
simu_online/
├── app.py                 # Flask 入口
├── backend/
│   ├── config.py          # 平台/路径/并发上限
│   ├── teams.py           # 队伍扫描、上传解压、加载校验
│   ├── runner.py          # 单 leg 子进程 + 输出解析
│   └── jobs.py            # 任务队列/并发/排名聚合
├── templates/index.html
├── static/{style.css,app.js}
├── teams/builtin/         # 内置前 10
├── teams/uploads/         # 上传队伍（gitignore）
├── maps/                  # 6 张地图
└── data/                  # 任务记录（gitignore）
```

## 注意

- 只监听 `127.0.0.1`，本地使用；不要直接暴露公网。
- 内置前 10 代码仅用于本地黑盒评测，不要打进比赛提交包（见 `NOTICE.md`）。
- 并发上限 24 是给本机 32 核留余量；服务器上想更高可以改 `backend/config.py` 的 `MAX_WORKERS`，但不要超过机器承受范围。
- 任务队列是单 worker：同一时间只跑一个评测；多个任务会排队，避免 CPU 争抢。
