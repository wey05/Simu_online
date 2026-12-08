# -*- coding: utf-8 -*-
"""Paths and constants for simu_online."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROJECT_ROOT = ROOT.parent

TEAMS_BUILTIN = ROOT / "teams" / "builtin"
TEAMS_UPLOADS = ROOT / "teams" / "uploads"
MAPS_DIR = ROOT / "maps"
DATA_DIR = ROOT / "data"
JOBS_DIR = DATA_DIR / "jobs"
TMP_DIR = DATA_DIR / "tmp"

DATA_DIR.mkdir(parents=True, exist_ok=True)
JOBS_DIR.mkdir(parents=True, exist_ok=True)
TMP_DIR.mkdir(parents=True, exist_ok=True)
TEAMS_UPLOADS.mkdir(parents=True, exist_ok=True)


def _platform_candidates():
    env = os.environ.get("SIMU_PLATFORM")
    if env:
        yield Path(env)
    yield ROOT / "platform" / "simulation_challenge"
    yield PROJECT_ROOT / "train_pkg" / "platform" / "simulation_challenge"
    yield PROJECT_ROOT / "platform" / "simulation_challenge"


def find_platform():
    for p in _platform_candidates():
        if (p / "src" / "main.py").exists() and (p / "src" / "core").exists():
            return p.resolve()
    return None


PLATFORM = find_platform()
MAIN = (PLATFORM / "src" / "main.py") if PLATFORM else None
CORE = (PLATFORM / "src" / "core") if PLATFORM else None

DEFAULT_MAPS = ["default", "my16_a", "my24_b"]
MAX_UPLOAD_BYTES = 100 * 1024 * 1024
DEFAULT_WORKERS = 8
MAX_WORKERS = 24
DEFAULT_GAMES = 5
LEG_TIMEOUT = 180.0

STATUS_FILE = DATA_DIR / "status.json"
