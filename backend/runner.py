# -*- coding: utf-8 -*-
"""Official-engine subprocess runner for one leg (5 red + 5 blue games)."""
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

from . import config

GAME_RE = re.compile(
    r"Game Over! Winner:\s*(\d+),\s*Steps:\s*(\d+),\s*Duration:\s*([\d.]+)s,\s*FPS:\s*([\d.]+)")
RED_STATS_RE = re.compile(
    r"【红方统计】\s*总对战场次:\s*(\d+).*?平均对战步数\(局\):\s*([\d.]+).*?"
    r"平均实际运行时长\(局\):\s*([\d.]+)秒", re.S)
BLUE_STATS_RE = re.compile(
    r"【蓝方统计】\s*总对战场次:\s*(\d+).*?平均对战步数\(局\):\s*([\d.]+).*?"
    r"平均实际运行时长\(局\):\s*([\d.]+)秒", re.S)
FPS_RE = re.compile(r"【帧率统计】.*?平均帧率:\s*([\d.]+)\s*FPS", re.S)

RESULT_PATTERNS = [
    ("红蓝双方均发生异常崩溃，判定为平局", 0, "crash_both"),
    ("红方发生异常崩溃，判定蓝方胜", 2, "crash_red"),
    ("蓝方发生异常崩溃，判定红方胜", 1, "crash_blue"),
    ("红蓝双方推理均超时，判定为平局", 0, "timeout_both"),
    ("红方推理超时，判定蓝方胜", 2, "timeout_red"),
    ("蓝方推理超时，判定红方胜", 1, "timeout_blue"),
    ("对局发生严重异常", 0, "fatal"),
]


_MAP_GRID_CACHE = {}


def _map_grid(path):
    """Read the terrain grid for lightweight UI previews.

    The engine's map format stores one-character cell codes.  We keep the
    preview as compact row strings so /api/maps stays small (a few KB for all
    maps) while the browser can still draw an accurate minimap.
    """
    key = str(path)
    cached = _MAP_GRID_CACHE.get(key)
    if cached is not None:
        return cached
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        cells = data.get("cells") or {}
        rows = cells.get("rows") or []
        grid = {
            "width": int(cells.get("width") or (len(rows[0]) if rows else 0)),
            "height": int(cells.get("height") or len(rows)),
            "rows": ["".join(str(cell) for cell in row) for row in rows],
        }
    except Exception:
        grid = {"width": 0, "height": 0, "rows": []}
    _MAP_GRID_CACHE[key] = grid
    return grid


def list_maps():
    maps = []
    for p in sorted(config.MAPS_DIR.glob("*.map")):
        name = p.stem
        grid = _map_grid(p)
        width = grid["width"] or (16 if "16" in name else 24)
        maps.append({
            "name": name, "path": str(p), "size": width,
            "width": grid["width"], "height": grid["height"],
            "grid": grid["rows"],
        })
    order = {n: i for i, n in enumerate(["default", "my16_a", "my16_b",
                                         "my24_b", "my24_c", "my24_d"])}
    maps.sort(key=lambda m: (order.get(m["name"], 99), m["name"]))
    return maps


def get_map(name):
    for m in list_maps():
        if m["name"] == name:
            return m
    return None


def parse_report(out):
    rep = {}
    m = RED_STATS_RE.search(out)
    if m:
        rep["red"] = {"games": int(m.group(1)), "steps": float(m.group(2)),
                      "time": float(m.group(3))}
    m = BLUE_STATS_RE.search(out)
    if m:
        rep["blue"] = {"games": int(m.group(1)), "steps": float(m.group(2)),
                       "time": float(m.group(3))}
    m = FPS_RE.search(out)
    if m:
        rep["fps"] = float(m.group(1))
    return rep


def parse_games(out):
    games = []
    for line in out.splitlines():
        m = GAME_RE.search(line)
        if m:
            games.append({"winner": int(m.group(1)), "steps": int(m.group(2)),
                          "duration": float(m.group(3)), "fps": float(m.group(4)),
                          "kind": "normal"})
            continue
        for text, winner, kind in RESULT_PATTERNS:
            if text in line:
                games.append({"winner": winner, "kind": kind})
                break
    return games


def _path_chain(agent_path):
    p = Path(agent_path).parent
    out = [str(p)]
    for _ in range(4):
        if p.parent == p:
            break
        p = p.parent
        out.append(str(p))
    return out


def run_leg(red, blue, map_info, games, timeout):
    if not config.PLATFORM:
        raise RuntimeError("platform not found; set SIMU_PLATFORM")
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    for k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS",
              "NUMEXPR_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "TORCH_NUM_THREADS"):
        env[k] = "1"
    paths = [str(config.CORE)]
    paths += _path_chain(red["agent_path"])
    paths += _path_chain(blue["agent_path"])
    env["PYTHONPATH"] = os.pathsep.join(paths + [env.get("PYTHONPATH", "")])
    cmd = [sys.executable, "-X", "utf8", str(config.MAIN),
           "--my_agent", red["agent_path"], "--opponent_agent", blue["agent_path"],
           "--map", map_info["path"], "--epochs", str(games),
           "--enable_timeout_check", "--enable_crash_check"]
    t0 = time.time()
    timed_out = False
    returncode = None
    out = ""
    try:
        proc = subprocess.run(cmd, cwd=str(config.PLATFORM), capture_output=True,
                              text=True, encoding="utf-8", errors="replace",
                              env=env, timeout=timeout)
        out = (proc.stdout or "") + ("\n" + proc.stderr if proc.stderr else "")
        returncode = proc.returncode
    except subprocess.TimeoutExpired as e:
        timed_out = True
        for part in (e.stdout, e.stderr):
            if part:
                out += part.decode("utf-8", "replace") if isinstance(part, bytes) else part
    except Exception as e:
        out = "RUNNER_EXCEPTION: " + repr(e)
    parsed = parse_games(out)[:games]
    while len(parsed) < games:
        parsed.append({"winner": 0, "kind": "unknown"})
    return {
        "red": red["name"],
        "red_id": red["id"],
        "blue": blue["name"],
        "blue_id": blue["id"],
        "map": map_info["name"],
        "map_size": map_info["size"],
        "games": parsed,
        "report": parse_report(out),
        "timed_out": timed_out,
        "returncode": returncode,
        "elapsed": round(time.time() - t0, 3),
        "tail": out[-1600:],
    }
