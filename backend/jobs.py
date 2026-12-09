# -*- coding: utf-8 -*-
"""Job queue, parallel leg execution and ranking aggregation."""
import concurrent.futures
import json
import queue
import random
import shutil
import threading
import time
import traceback
import uuid
from collections import defaultdict
from pathlib import Path

from . import config, runner, teams

JOB_LOCK = threading.Lock()
JOBS = {}
QUEUE = queue.Queue()
WORKER_STARTED = False


def _job_dir(job_id):
    d = config.JOBS_DIR / job_id
    d.mkdir(parents=True, exist_ok=True)
    return d


def _save_job(job):
    path = _job_dir(job["id"]) / "job.json"
    with JOB_LOCK:
        payload = {k: v for k, v in job.items() if k != "result"}
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=2),
                        encoding="utf-8")


def _save_result(job):
    path = _job_dir(job["id"]) / "result.json"
    path.write_text(json.dumps(job.get("result"), ensure_ascii=False, indent=2),
                    encoding="utf-8")


def _append_record(job, rec):
    path = _job_dir(job["id"]) / "results.jsonl"
    with JOB_LOCK:
        with path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def _load_existing():
    if not config.JOBS_DIR.exists():
        return
    for d in sorted(config.JOBS_DIR.iterdir()):
        if not d.is_dir():
            continue
        p = d / "job.json"
        if not p.exists():
            continue
        try:
            job = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        if job.get("status") in ("running", "queued"):
            job["status"] = "error"
            job["error"] = "server restarted before job finished"
        res = d / "result.json"
        if res.exists():
            try:
                job["result"] = json.loads(res.read_text(encoding="utf-8"))
            except Exception:
                pass
        JOBS[job["id"]] = job


def start_worker():
    global WORKER_STARTED
    with JOB_LOCK:
        if WORKER_STARTED:
            return
        WORKER_STARTED = True
    _load_existing()
    t = threading.Thread(target=_worker_loop, name="simu-job-worker", daemon=True)
    t.start()


def _log_dirs():
    if not config.PLATFORM:
        return []
    return [config.PLATFORM / "log", config.PLATFORM / "replay_log"]


def _snapshot_logs():
    snap = {}
    for d in _log_dirs():
        if d.exists():
            snap[str(d)] = {p.name for p in d.iterdir()}
        else:
            snap[str(d)] = None
    return snap


def _clean_new_logs(snap):
    for d in _log_dirs():
        key = str(d)
        old = snap.get(key, None)
        if not d.exists():
            continue
        for p in d.iterdir():
            if old is not None and p.name in old:
                continue
            try:
                if p.is_dir():
                    shutil.rmtree(p, ignore_errors=True)
                else:
                    p.unlink(missing_ok=True)
            except Exception:
                pass


def _worker_loop():
    while True:
        job_id = QUEUE.get()
        if job_id is None:
            continue
        job = JOBS.get(job_id)
        if not job:
            continue
        snap = _snapshot_logs()
        try:
            _run_job(job)
        except Exception as e:
            with JOB_LOCK:
                job["status"] = "error"
                job["error"] = repr(e) + "\n" + traceback.format_exc()[-2000:]
                job["finished"] = time.time()
            _save_job(job)
        finally:
            _clean_new_logs(snap)
            QUEUE.task_done()


def _build_tasks(job):
    roster = [teams.get_team(tid) for tid in job["team_ids"]]
    if any(t is None for t in roster):
        raise ValueError("some teams no longer exist")
    map_infos = [runner.get_map(m) for m in job["maps"]]
    if any(m is None for m in map_infos):
        raise ValueError("some maps no longer exist")
    pairs = []
    if job["mode"] == "single":
        pairs = [(0, 1)]
    else:
        for i in range(len(roster)):
            for j in range(i + 1, len(roster)):
                pairs.append((i, j))
    tasks = []
    for i, j in pairs:
        for mp in map_infos:
            if job["side_mode"] in ("both", "red"):
                tasks.append({"red": roster[i], "blue": roster[j], "map": mp, "leg": 0})
            if job["side_mode"] in ("both", "blue"):
                tasks.append({"red": roster[j], "blue": roster[i], "map": mp, "leg": 1})
    if job.get("shuffle"):
        rng = random.Random(int(job.get("seed", 0)))
        rng.shuffle(tasks)
    return tasks, roster, map_infos


def _run_job(job):
    with JOB_LOCK:
        job["status"] = "running"
        job["started"] = time.time()
        job["progress"] = 0
        job["done_legs"] = 0
    _save_job(job)
    tasks, roster, map_infos = _build_tasks(job)
    with JOB_LOCK:
        job["total_legs"] = len(tasks)
        job["roster"] = [{"id": t["id"], "name": t["name"]} for t in roster]
        job["map_infos"] = [{"name": m["name"], "size": m["size"]} for m in map_infos]
    _save_job(job)
    records = []
    completed = 0
    games = int(job["games_per_side"])
    timeout = float(job.get("timeout", config.LEG_TIMEOUT))
    workers = max(1, min(int(job["workers"]), config.MAX_WORKERS))

    def one(task):
        return runner.run_leg(task["red"], task["blue"], task["map"], games, timeout)

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(one, t): t for t in tasks}
        for fut in concurrent.futures.as_completed(futs):
            try:
                rec = fut.result()
            except Exception as e:
                t = futs[fut]
                rec = {
                    "red": t["red"]["name"], "red_id": t["red"]["id"],
                    "blue": t["blue"]["name"], "blue_id": t["blue"]["id"],
                    "map": t["map"]["name"], "map_size": t["map"]["size"],
                    "games": [{"winner": 0, "kind": "runner_error"} for _ in range(games)],
                    "report": {}, "timed_out": False, "returncode": None,
                    "elapsed": 0, "tail": repr(e),
                }
            records.append(rec)
            _append_record(job, rec)
            completed += 1
            with JOB_LOCK:
                job["done_legs"] = completed
                job["progress"] = round(completed / len(tasks) * 100, 1) if tasks else 100.0
            if completed % 5 == 0 or completed == len(tasks):
                _save_job(job)
    result = aggregate(records, roster, map_infos, job)
    with JOB_LOCK:
        job["result"] = result
        job["status"] = "done"
        job["finished"] = time.time()
        job["progress"] = 100.0
    _save_job(job)
    _save_result(job)


def _empty_stat(name):
    return {
        "id": name.get("id"), "name": name.get("name"), "games": 0, "w": 0,
        "l": 0, "d": 0, "points": 0, "steps": 0.0, "time": 0.0, "fps": 0.0,
        "metric_games": 0, "bad_legs": 0, "per_map": {},
    }


def aggregate(records, roster, map_infos, job):
    stats = {t["id"]: _empty_stat(t) for t in roster}
    for t in roster:
        for mp in map_infos:
            stats[t["id"]]["per_map"][mp["name"]] = {
                "games": 0, "w": 0, "l": 0, "d": 0, "points": 0, "winrate": 0.0}
    pair_stats = defaultdict(lambda: {"a_wins": 0, "b_wins": 0, "draws": 0,
                                      "games": 0, "by_map": {}})
    kinds = defaultdict(int)
    for rec in records:
        rid, bid = rec["red_id"], rec["blue_id"]
        if rid not in stats or bid not in stats:
            continue
        if rec.get("timed_out") or rec.get("returncode") not in (0, None):
            stats[rid]["bad_legs"] += 1
            stats[bid]["bad_legs"] += 1
        mp = rec.get("map")
        key = tuple(sorted((rid, bid)))
        ps = pair_stats[key]
        ps["a"], ps["b"] = key
        ps["by_map"].setdefault(mp, {"a_wins": 0, "b_wins": 0, "draws": 0, "games": 0})
        for g in rec["games"]:
            winner = g.get("winner", 0)
            kinds[g.get("kind", "?")] += 1
            for tid, side in ((rid, "red"), (bid, "blue")):
                s = stats[tid]
                s["games"] += 1
                pm = s["per_map"][mp]
                pm["games"] += 1
                won = (winner == 1 and side == "red") or (winner == 2 and side == "blue")
                drew = winner not in (1, 2)  # Winner 3 / 0 = draw; 0 also covers crash/timeout draw
                if drew:
                    s["d"] += 1
                    pm["d"] += 1
                elif won:
                    s["w"] += 1
                    pm["w"] += 1
                else:
                    s["l"] += 1
                    pm["l"] += 1
                steps, duration, fps = g.get("steps"), g.get("duration"), g.get("fps")
                rep = rec.get("report") or {}
                side_rep = rep.get(side) or {}
                if steps is None:
                    steps = side_rep.get("steps")
                if duration is None:
                    duration = side_rep.get("time")
                if fps is None:
                    fps = rep.get("fps")
                if steps is not None and duration is not None:
                    s["steps"] += float(steps)
                    s["time"] += float(duration)
                    s["fps"] += float(fps or 0.0)
                    s["metric_games"] += 1
            ps["games"] += 1
            pmps = ps["by_map"][mp]
            pmps["games"] += 1
            if winner not in (1, 2):
                ps["draws"] += 1
                pmps["draws"] += 1
            else:
                winner_id = rid if winner == 1 else bid
                if winner_id == key[0]:
                    ps["a_wins"] += 1
                    pmps["a_wins"] += 1
                else:
                    ps["b_wins"] += 1
                    pmps["b_wins"] += 1
    rows = []
    for tid, s in stats.items():
        games = s["games"]
        s["points"] = s["w"] * 3 + s["d"]
        s["winrate"] = s["w"] / games * 100 if games else 0.0
        s["avg_points"] = s["points"] / games if games else 0.0
        mg = s["metric_games"]
        s["avg_steps"] = s["steps"] / mg if mg else 0.0
        s["avg_time"] = s["time"] / mg if mg else 0.0
        s["avg_fps"] = s["fps"] / mg if mg else 0.0
        for pm in s["per_map"].values():
            pm["points"] = pm["w"] * 3 + pm["d"]
            pm["winrate"] = pm["w"] / pm["games"] * 100 if pm["games"] else 0.0
        rows.append(s)
    metric = job.get("ranking", "winrate")
    if metric == "points":
        rows.sort(key=lambda x: (-x["points"], -x["winrate"], -x["avg_points"], x["name"]))
    elif metric == "avg_points":
        rows.sort(key=lambda x: (-x["avg_points"], -x["winrate"], -x["points"], x["name"]))
    else:
        rows.sort(key=lambda x: (-x["winrate"], -x["points"], -x["avg_points"], x["name"]))
    for i, r in enumerate(rows, 1):
        r["rank"] = i
    pairs = []
    for (a, b), ps in pair_stats.items():
        pairs.append({
            "a": a, "b": b, **{k: ps[k] for k in ("games", "a_wins", "b_wins", "draws")},
            "by_map": ps["by_map"],
        })
    return {
        "job_id": job["id"],
        "mode": job["mode"],
        "maps": [m["name"] for m in map_infos],
        "games_per_side": job["games_per_side"],
        "side_mode": job["side_mode"],
        "ranking": metric,
        "games_total": sum(r["games"] for r in rows) // 2,
        "rows": rows,
        "pairs": pairs,
        "kinds": dict(kinds),
        "bad_legs": sum(1 for rec in records
                        if rec.get("timed_out") or rec.get("returncode") not in (0, None)),
    }


def create_job(payload):
    team_ids = payload.get("team_ids") or []
    if not isinstance(team_ids, list):
        raise ValueError("team_ids must be a list")
    team_ids = [str(x) for x in team_ids]
    if len(set(team_ids)) != len(team_ids):
        raise ValueError("duplicate teams")
    if len(team_ids) < 2:
        raise ValueError("select at least 2 teams")
    mode = payload.get("mode", "round_robin")
    if mode not in ("single", "round_robin"):
        raise ValueError("mode must be single or round_robin")
    if mode == "single" and len(team_ids) != 2:
        raise ValueError("single mode requires exactly 2 teams")
    maps = payload.get("maps") or config.DEFAULT_MAPS
    if not isinstance(maps, list) or not maps:
        raise ValueError("select at least 1 map")
    maps = [str(m) for m in maps]
    if any(runner.get_map(m) is None for m in maps):
        raise ValueError("unknown map")
    games = int(payload.get("games_per_side", config.DEFAULT_GAMES))
    if not 1 <= games <= 20:
        raise ValueError("games_per_side must be 1..20")
    workers = int(payload.get("workers", config.DEFAULT_WORKERS))
    if not 1 <= workers <= config.MAX_WORKERS:
        raise ValueError(f"workers must be 1..{config.MAX_WORKERS}")
    side_mode = payload.get("side_mode", "both")
    if side_mode not in ("both", "red", "blue"):
        raise ValueError("side_mode must be both/red/blue")
    ranking = payload.get("ranking", "winrate")
    if ranking not in ("winrate", "points", "avg_points"):
        raise ValueError("ranking must be winrate/points/avg_points")
    timeout = float(payload.get("timeout", config.LEG_TIMEOUT))
    if not 10 <= timeout <= 900:
        raise ValueError("timeout must be 10..900 seconds")
    for tid in team_ids:
        if teams.get_team(tid) is None:
            raise ValueError("team not found: " + tid)
    job = {
        "id": "job_" + time.strftime("%Y%m%d_%H%M%S") + "_" + uuid.uuid4().hex[:6],
        "mode": mode,
        "team_ids": team_ids,
        "maps": maps,
        "games_per_side": games,
        "workers": workers,
        "side_mode": side_mode,
        "ranking": ranking,
        "timeout": timeout,
        "seed": int(payload.get("seed", 0)),
        "shuffle": bool(payload.get("shuffle", False)),
        "status": "queued",
        "progress": 0,
        "done_legs": 0,
        "total_legs": 0,
        "created": time.time(),
    }
    with JOB_LOCK:
        JOBS[job["id"]] = job
    _save_job(job)
    QUEUE.put(job["id"])
    return job


def list_jobs(limit=20, offset=0, query="", status=""):
    limit = max(1, min(int(limit), 100))
    offset = max(0, int(offset))
    with JOB_LOCK:
        rows = list(JOBS.values())
    name_map = {t["id"]: t["name"] for t in teams.list_teams()}
    query = (query or "").strip().lower()
    status = (status or "").strip().lower()

    def team_names(job):
        return [name_map.get(t, t) for t in job.get("team_ids", [])]

    def matches(job):
        if status and job.get("status") != status:
            return False
        if not query:
            return True
        hay = " ".join([
            job.get("id", ""),
            " ".join(team_names(job)),
            " ".join(job.get("maps", []) or []),
            job.get("mode", ""),
            job.get("status", ""),
        ]).lower()
        return query in hay

    rows = [j for j in rows if matches(j)]
    rows.sort(key=lambda j: j.get("created", 0), reverse=True)
    total = len(rows)
    page = rows[offset:offset + limit]
    items = []
    for j in page:
        item = {k: j.get(k) for k in
                ("id", "mode", "status", "progress", "done_legs", "total_legs",
                 "created", "started", "finished", "workers", "games_per_side",
                 "maps", "ranking", "team_ids")}
        item["teams"] = team_names(j)
        items.append(item)
    return {"items": items, "total": total, "limit": limit, "offset": offset}


def delete_job(job_id):
    with JOB_LOCK:
        job = JOBS.get(job_id)
        if not job:
            return False, "job not found"
        if job.get("status") in ("running", "queued"):
            return False, "cannot delete a running or queued job"
        JOBS.pop(job_id, None)
    shutil.rmtree(config.JOBS_DIR / job_id, ignore_errors=True)
    return True, "deleted"


def delete_jobs(ids):
    deleted, skipped = [], []
    for job_id in ids:
        ok, msg = delete_job(job_id)
        if ok:
            deleted.append(job_id)
        else:
            skipped.append({"id": job_id, "error": msg})
    return deleted, skipped


def get_job(job_id):
    with JOB_LOCK:
        job = JOBS.get(job_id)
        if not job:
            return None
        return json.loads(json.dumps(job, ensure_ascii=False))
