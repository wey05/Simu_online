# -*- coding: utf-8 -*-
"""Team registry, upload extraction and validation."""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
import uuid
import zipfile
from pathlib import Path

from . import config

AGENT_CANDIDATES = ("agent.py",)


def _safe_name(text, fallback="team"):
    text = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(text or "")).strip()
    text = re.sub(r"\s+", "_", text)
    return text[:60] or fallback


def _slug(text):
    text = _safe_name(text)
    text = re.sub(r"[^0-9A-Za-z_\-\u4e00-\u9fff]+", "_", text).strip("_")
    return text[:40] or uuid.uuid4().hex[:8]


def _read_meta(root):
    meta_path = root / "meta.json"
    if meta_path.exists():
        try:
            return json.loads(meta_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {}


def _find_agent(root):
    hits = []
    for p in root.rglob("agent.py"):
        if "__pycache__" in p.parts:
            continue
        hits.append(p)
    hits.sort(key=lambda p: (len(p.relative_to(root).parts), len(str(p)), str(p)))
    return hits


def _team_from_dir(root, builtin):
    meta = _read_meta(root)
    agents = _find_agent(root)
    if not agents:
        return None
    agent = root / meta.get("agent", agents[0].relative_to(root))
    if not agent.exists():
        agent = agents[0]
    rel = agent.relative_to(root).as_posix()
    team_id = meta.get("id") or root.name
    return {
        "id": team_id,
        "name": meta.get("name") or root.name,
        "description": meta.get("description", ""),
        "builtin": bool(builtin),
        "agent": rel,
        "path": str(root.resolve()),
        "agent_path": str(agent.resolve()),
        "created": meta.get("created", 0),
    }


def list_teams():
    teams = []
    if config.TEAMS_BUILTIN.exists():
        for d in sorted(config.TEAMS_BUILTIN.iterdir(), key=lambda p: p.name):
            if d.is_dir():
                t = _team_from_dir(d, True)
                if t:
                    teams.append(t)
    if config.TEAMS_UPLOADS.exists():
        ups = []
        for d in config.TEAMS_UPLOADS.iterdir():
            if d.is_dir() and d.name != "__pycache__":
                t = _team_from_dir(d, False)
                if t:
                    ups.append(t)
        ups.sort(key=lambda t: t.get("created", 0), reverse=True)
        teams.extend(ups)
    return teams


def get_team(team_id):
    for t in list_teams():
        if t["id"] == team_id:
            return t
    return None


def delete_upload(team_id):
    t = get_team(team_id)
    if not t:
        return False, "team not found"
    if t["builtin"]:
        return False, "builtin teams cannot be deleted"
    shutil.rmtree(t["path"], ignore_errors=True)
    return True, "deleted"


def rename_upload(team_id, new_name):
    t = get_team(team_id)
    if not t:
        return False, "team not found"
    if t["builtin"]:
        return False, "builtin teams cannot be renamed"
    new_name = (new_name or "").strip()
    if not new_name:
        return False, "name cannot be empty"
    if len(new_name) > 60:
        return False, "name too long (max 60)"
    meta_path = Path(t["path"]) / "meta.json"
    meta = _read_meta(Path(t["path"]))
    meta["name"] = new_name
    meta["id"] = t["id"]
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2),
                         encoding="utf-8")
    return True, new_name


def team_zip(team_id):
    """Return (BytesIO zip, download_name) with the team's code and resources.

    Excludes app metadata and Python caches so the archive is a clean code drop.
    """
    t = get_team(team_id)
    if not t:
        raise ValueError("team not found")
    root = Path(t["path"])
    folder = _safe_name(t["name"]) or t["id"]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for p in root.rglob("*"):
            if not p.is_file():
                continue
            rel = p.relative_to(root)
            if "__pycache__" in rel.parts or p.suffix.lower() in (".pyc", ".pyo"):
                continue
            if p.name == "meta.json" and rel.parent == Path("."):
                continue
            z.write(p, arcname=f"{folder}/{rel.as_posix()}")
    buf.seek(0)
    download_name = f"{t['id']}_code.zip"
    return buf, download_name


def _safe_extract_zip(zf, dest):
    dest = dest.resolve()
    for info in zf.infolist():
        name = info.filename
        target = (dest / name).resolve()
        if not str(target).startswith(str(dest)):
            raise ValueError("zip path traversal: " + name)
    zf.extractall(dest)


def _extract_archive(path, dest):
    low = path.name.lower()
    dest.mkdir(parents=True, exist_ok=True)
    if low.endswith(".zip"):
        with zipfile.ZipFile(path) as z:
            _safe_extract_zip(z, dest)
        return "zip"
    # rar / 7z: try tar (bsdtar on Windows reads both), then 7z/unrar
    if low.endswith((".rar", ".7z")):
        for cmd in (["tar", "-xf", str(path), "-C", str(dest)],
                    ["7z", "x", "-y", f"-o{dest}", str(path)],
                    ["unrar", "x", "-y", str(path), str(dest)]):
            try:
                r = subprocess.run(cmd, capture_output=True, text=True,
                                   encoding="utf-8", errors="replace", timeout=180)
                if r.returncode == 0:
                    return cmd[0]
            except Exception:
                continue
        raise ValueError("cannot extract .rar/.7z on this machine; please upload .zip")
    if low.endswith((".tar", ".tgz", ".tar.gz", ".tbz2", ".tar.bz2")):
        import tarfile
        with tarfile.open(path) as tf:
            tf.extractall(dest)
        return "tar"
    raise ValueError("unsupported archive type: " + path.name)


def _expand_nested(root, depth=0):
    if depth >= 2:
        return
    for p in list(root.rglob("*")):
        if not p.is_file() or p.suffix.lower() not in (".zip", ".rar", ".7z"):
            continue
        dest = p.parent / ("_x_" + _safe_name(p.stem))
        try:
            _extract_archive(p, dest)
            _expand_nested(dest, depth + 1)
        except Exception:
            continue


def _friendly_load_error(msg):
    m = re.search(r"No module named '([^']+)'", msg)
    if m:
        mod = m.group(1).split(".")[0]
        return (f"缺少模块 `{mod}`。如果它是队伍同目录下的包/文件，"
                f"请把整个队伍目录（agent.py + {mod}/）压成 zip 上传，"
                f"不要只传单个 agent.py；如果是第三方库，请确认平台环境已安装。")
    if "No such file or directory" in msg:
        return "缺少同目录资源文件。请把 agent.py 和它依赖的模型/配置一起压成 zip 上传。"
    return "agent failed to load: " + msg[-1200:]


def _validate_agent(agent_path):
    if not config.PLATFORM or not config.CORE:
        return True, "platform not found; skipped validation"
    modname = "agent_under_test_" + uuid.uuid4().hex[:10]
    code = (
        "import importlib.util, sys\n"
        f"p = {str(agent_path)!r}\n"
        f"s = importlib.util.spec_from_file_location({modname!r}, p)\n"
        "m = importlib.util.module_from_spec(s)\n"
        f"sys.modules[{modname!r}] = m\n"
        "try:\n"
        "    s.loader.exec_module(m)\n"
        "    a = m.Agent()\n"
        "finally:\n"
        f"    sys.modules.pop({modname!r}, None)\n"
        "print('LOAD_OK')\n"
    )
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    paths = [str(config.CORE), str(Path(agent_path).parent)]
    parent = Path(agent_path).parent
    while parent.parent != parent and len(paths) < 8:
        parent = parent.parent
        paths.append(str(parent))
    env["PYTHONPATH"] = os.pathsep.join(paths + [env.get("PYTHONPATH", "")])
    try:
        r = subprocess.run([sys.executable, "-X", "utf8", "-c", code],
                           cwd=str(config.PLATFORM), capture_output=True,
                           text=True, encoding="utf-8", errors="replace",
                           env=env, timeout=60)
        if "LOAD_OK" in (r.stdout or ""):
            return True, "ok"
        msg = (r.stderr or r.stdout or "").strip()
        return False, msg[-1200:]
    except Exception as e:
        return False, repr(e)


def _store_upload(source_root, agent_rel, team_name, token):
    team_name = (team_name or "").strip() or "上传队伍"
    team_id = "up_" + time.strftime("%Y%m%d_%H%M%S") + "_" + _slug(team_name)
    dest = config.TEAMS_UPLOADS / team_id
    if dest.exists():
        team_id += "_" + token[:4]
        dest = config.TEAMS_UPLOADS / team_id
    shutil.copytree(source_root, dest)
    meta = {
        "id": team_id,
        "name": team_name,
        "description": "上传 · " + agent_rel,
        "builtin": False,
        "agent": agent_rel,
        "created": time.time(),
    }
    (dest / "meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return _team_from_dir(dest, False)


def add_upload(file_storage, display_name=None):
    filename = file_storage.filename or "upload.zip"
    low = filename.lower()
    if low.endswith(".tar.gz"):
        ext = ".tar.gz"
    elif low.endswith(".tar.bz2"):
        ext = ".tar.bz2"
    elif low.endswith(".tbz2"):
        ext = ".tbz2"
    else:
        ext = Path(filename).suffix.lower()
    token = uuid.uuid4().hex[:12]
    work = config.TMP_DIR / ("upload_" + token)
    work.mkdir(parents=True, exist_ok=True)
    try:
        if ext == ".py":
            agent = work / "agent.py"
            file_storage.save(str(agent))
            if agent.stat().st_size > config.MAX_UPLOAD_BYTES:
                raise ValueError("file too large")
            ok, msg = _validate_agent(agent)
            if not ok:
                raise ValueError(_friendly_load_error(msg))
            stem = Path(filename).stem
            team_name = display_name.strip() if display_name else stem
            if not team_name or team_name.lower() == "agent":
                team_name = "上传队伍"
            return _store_upload(work, "agent.py", team_name, token)

        if ext not in (".zip", ".rar", ".7z", ".tar", ".tgz", ".tar.gz", ".tbz2", ".tar.bz2"):
            raise ValueError("please upload agent.py, .zip (recommended), .rar, .7z or .tar.gz")
        archive = work / ("source" + ext)
        file_storage.save(str(archive))
        size = archive.stat().st_size
        if size > config.MAX_UPLOAD_BYTES:
            raise ValueError(f"file too large: {size/1024/1024:.1f} MB > 100 MB")
        extracted = work / "extracted"
        _extract_archive(archive, extracted)
        _expand_nested(extracted)
        agents = _find_agent(extracted)
        if not agents:
            raise ValueError("no agent.py found in the archive")
        chosen = agents[0]
        ok, msg = _validate_agent(chosen)
        if not ok:
            raise ValueError(_friendly_load_error(msg))
        team_name = display_name.strip() if display_name else Path(filename).stem
        team_name = team_name or chosen.parent.name
        return _store_upload(extracted, chosen.relative_to(extracted).as_posix(),
                             team_name, token)
    finally:
        shutil.rmtree(work, ignore_errors=True)
