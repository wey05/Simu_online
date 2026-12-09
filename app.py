# -*- coding: utf-8 -*-
"""simu_online Flask app: built-in top-10 teams + upload + match/ranking."""
import csv
import io
import json
import os
from pathlib import Path

from flask import Flask, jsonify, render_template, request, send_file

from backend import config, jobs, runner, teams

app = Flask(__name__, static_folder="static", template_folder="templates")
app.config["MAX_CONTENT_LENGTH"] = config.MAX_UPLOAD_BYTES
jobs.start_worker()


@app.get("/")
def index():
    return render_template("index.html")


@app.get("/api/status")
def api_status():
    return jsonify({
        "ok": True,
        "platform": str(config.PLATFORM) if config.PLATFORM else None,
        "platform_found": bool(config.PLATFORM),
        "max_workers": config.MAX_WORKERS,
        "default_workers": config.DEFAULT_WORKERS,
        "default_games": config.DEFAULT_GAMES,
        "default_maps": config.DEFAULT_MAPS,
        "max_upload_mb": round(config.MAX_UPLOAD_BYTES / 1024 / 1024, 1),
    })


@app.get("/api/teams")
def api_teams():
    out = []
    for t in teams.list_teams():
        out.append({
            "id": t["id"], "name": t["name"], "description": t["description"],
            "builtin": t["builtin"], "agent": t["agent"], "created": t.get("created", 0),
        })
    return jsonify(out)


@app.post("/api/teams/upload")
def api_upload():
    if "file" not in request.files:
        return jsonify({"ok": False, "error": "missing file"}), 400
    f = request.files["file"]
    if not f or not f.filename:
        return jsonify({"ok": False, "error": "empty file"}), 400
    try:
        t = teams.add_upload(f, request.form.get("name", "").strip())
        return jsonify({"ok": True, "team": {
            "id": t["id"], "name": t["name"], "description": t["description"],
            "builtin": t["builtin"], "agent": t["agent"]}})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 400


@app.delete("/api/teams/<team_id>")
def api_delete_team(team_id):
    ok, msg = teams.delete_upload(team_id)
    if ok:
        return jsonify({"ok": True, "message": msg})
    return jsonify({"ok": False, "error": msg}), 400


@app.patch("/api/teams/<team_id>")
def api_rename_team(team_id):
    payload = request.get_json(silent=True) or {}
    ok, msg = teams.rename_upload(team_id, payload.get("name", ""))
    if ok:
        return jsonify({"ok": True, "name": msg})
    return jsonify({"ok": False, "error": msg}), 400


@app.get("/api/teams/<team_id>/download")
def api_download_team(team_id):
    try:
        buf, name = teams.team_zip(team_id)
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 404
    return send_file(buf, mimetype="application/zip", as_attachment=True,
                     download_name=name)


@app.get("/api/maps")
def api_maps():
    return jsonify(runner.list_maps())


@app.post("/api/jobs")
def api_create_job():
    payload = request.get_json(silent=True) or {}
    try:
        job = jobs.create_job(payload)
        return jsonify({"ok": True, "job": jobs.get_job(job["id"])})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 400


@app.get("/api/jobs")
def api_jobs():
    try:
        limit = int(request.args.get("limit", 20))
        offset = int(request.args.get("offset", 0))
    except ValueError:
        return jsonify({"ok": False, "error": "limit/offset must be integers"}), 400
    return jsonify(jobs.list_jobs(
        limit=limit, offset=offset,
        query=request.args.get("q", ""),
        status=request.args.get("status", ""),
    ))


@app.get("/api/jobs/<job_id>")
def api_job(job_id):
    job = jobs.get_job(job_id)
    if not job:
        return jsonify({"ok": False, "error": "job not found"}), 404
    return jsonify({"ok": True, "job": job})


@app.delete("/api/jobs/<job_id>")
def api_delete_job(job_id):
    ok, msg = jobs.delete_job(job_id)
    if ok:
        return jsonify({"ok": True, "message": msg})
    return jsonify({"ok": False, "error": msg}), 400


@app.post("/api/jobs/batch-delete")
def api_batch_delete_jobs():
    payload = request.get_json(silent=True) or {}
    ids = payload.get("ids") or []
    if not isinstance(ids, list) or not ids:
        return jsonify({"ok": False, "error": "ids must be a non-empty list"}), 400
    deleted, skipped = jobs.delete_jobs([str(x) for x in ids])
    return jsonify({"ok": True, "deleted": deleted, "skipped": skipped})


@app.get("/api/jobs/<job_id>/csv")
def api_job_csv(job_id):
    job = jobs.get_job(job_id)
    if not job or not job.get("result"):
        return jsonify({"ok": False, "error": "result not ready"}), 404
    rows = job["result"]["rows"]
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["排名", "队伍", "总局数", "胜", "负", "平", "胜率%",
                "总得分", "平均得分", "平均步数", "平均时长(秒)", "平均帧率", "异常leg数"])
    for r in rows:
        w.writerow([r["rank"], r["name"], r["games"], r["w"], r["l"], r["d"],
                    f"{r['winrate']:.2f}", r["points"], f"{r['avg_points']:.3f}",
                    f"{r['avg_steps']:.2f}", f"{r['avg_time']:.2f}",
                    f"{r['avg_fps']:.2f}", r["bad_legs"]])
    data = buf.getvalue().encode("utf-8-sig")
    return send_file(io.BytesIO(data), mimetype="text/csv",
                     as_attachment=True, download_name=job_id + "_ranking.csv")


@app.errorhandler(413)
def too_large(e):
    return jsonify({"ok": False, "error": "upload too large (max 100 MB)"}), 413


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8765"))
    print("simu_online on http://127.0.0.1:%d" % port)
    if config.PLATFORM:
        print("platform:", config.PLATFORM)
    else:
        print("WARNING: platform not found; set SIMU_PLATFORM")
    app.run(host="127.0.0.1", port=port, debug=False, threaded=True)
