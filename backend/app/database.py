import json
import sqlite3
from datetime import datetime, timezone

from fastapi import HTTPException


def now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class Database:
    def __init__(self, path):
        self.conn = sqlite3.connect(path, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS jobs (
                id TEXT PRIMARY KEY, mode TEXT NOT NULL, workflow_id TEXT NOT NULL,
                prompt TEXT NOT NULL, negative_prompt TEXT DEFAULT '', duration_sec INTEGER NOT NULL,
                aspect_ratio TEXT NOT NULL, quality TEXT NOT NULL, width INTEGER NOT NULL,
                height INTEGER NOT NULL, fps INTEGER NOT NULL, frames INTEGER NOT NULL,
                count INTEGER NOT NULL DEFAULT 1, motion_strength INTEGER NOT NULL DEFAULT 5,
                seed INTEGER NOT NULL, start_frame_path TEXT, end_frame_path TEXT,
                reference_image_path TEXT, reference_video_path TEXT, source TEXT NOT NULL DEFAULT 'web',
                status TEXT NOT NULL DEFAULT 'queued', progress INTEGER NOT NULL DEFAULT 0,
                stage_text TEXT DEFAULT '', current_batch INTEGER NOT NULL DEFAULT 0,
                error TEXT, outputs_json TEXT DEFAULT '[]', created_at TEXT NOT NULL,
                started_at TEXT, completed_at TEXT
            );
            CREATE TABLE IF NOT EXISTS extracted_frames (
                job_id TEXT NOT NULL, output_index INTEGER NOT NULL, path TEXT NOT NULL,
                file_id TEXT NOT NULL, PRIMARY KEY(job_id, output_index)
            );
            CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON jobs(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
        """)

        columns = {r[1] for r in self.conn.execute("PRAGMA table_info(jobs)")}
        for key, spec in (("reference_image_path", "TEXT"), ("ref_image_size", "TEXT DEFAULT 'match'"),
                          ("extra_reference_paths", "TEXT DEFAULT '[]'"), ("direct_1080", "INTEGER DEFAULT 0"),
                          ("sol_attention", "INTEGER DEFAULT 0"), ("generation_profile", "TEXT"),
                          ("h3_motion", "REAL"), ("h3_cfg", "REAL"), ("h3_ref_weight", "REAL"), ("h3_camera", "TEXT"),
                          ("h3_travel", "INTEGER"), ("h3_hold", "INTEGER"), ("h3_arrival", "INTEGER"),
                          ("h3_steps", "INTEGER"), ("h3_lora_strength", "REAL"), ("h3_sol_start", "REAL"),
                          ("upscale_model", "TEXT"), ("source_job_id", "TEXT"), ("source_index", "INTEGER")):
            if key not in columns:
                self.conn.execute(f"ALTER TABLE jobs ADD COLUMN {key} {spec}")

    def insert(self, job):
        values = dict(job)
        values["extra_reference_paths"] = json.dumps(job.get("extra_reference_paths", []))
        values["outputs_json"] = json.dumps(values.pop("outputs"))
        columns = ", ".join(values)
        marks = ", ".join("?" for _ in values)
        self.conn.execute(f"INSERT INTO jobs ({columns}) VALUES ({marks})", tuple(values.values()))

    def update(self, job_id, **values):
        if "outputs" in values:
            values["outputs_json"] = json.dumps(values.pop("outputs"), ensure_ascii=False)
        fields = ", ".join(f"{key}=?" for key in values)
        self.conn.execute(f"UPDATE jobs SET {fields} WHERE id=?", (*values.values(), job_id))

    @staticmethod
    def decode(row):
        job = dict(row)
        job["extra_reference_paths"] = json.loads(job["extra_reference_paths"])
        job["direct_1080"] = bool(job["direct_1080"])
        job["sol_attention"] = bool(job["sol_attention"])
        if job["generation_profile"] is None:
            job.pop("generation_profile")
        job["outputs"] = json.loads(job.pop("outputs_json"))
        return job

    def get(self, job_id):
        row = self.conn.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "任务不存在")
        return self.decode(row)

    def list(self, limit, offset, status):
        filters = {"all": "", "active": " WHERE status IN ('queued','running')",
                   "completed": " WHERE status='completed'", "failed": " WHERE status='failed'"}
        clause = filters[status]
        total = self.conn.execute("SELECT count(*) FROM jobs" + clause).fetchone()[0]
        rows = self.conn.execute("SELECT * FROM jobs" + clause + " ORDER BY created_at DESC LIMIT ? OFFSET ?", (limit, offset))
        return {"total": total, "jobs": [self.decode(row) for row in rows]}

    def recover(self):
        self.conn.execute("UPDATE jobs SET status='failed', error=?, stage_text=?, completed_at=? WHERE status='running'",
                          ("服务重启，渲染中断", "渲染已中断", now()))
        return [row[0] for row in self.conn.execute("SELECT id FROM jobs WHERE status='queued' ORDER BY created_at")]

    def delete(self, job_id):
        self.conn.execute("DELETE FROM jobs WHERE id=?", (job_id,))
        self.conn.execute("DELETE FROM extracted_frames WHERE job_id=?", (job_id,))
