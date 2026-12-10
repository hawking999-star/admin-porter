"""Process the audio-v2 remediation queue without depending on Railway.

The script prefers the active R2 object, falls back to the original source,
validates it with FFprobe/FFmpeg, and uploads through the authenticated Edge
Function so the bucket-capacity guard is always enforced. It is resumable and
never logs secrets.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import requests
from supabase import create_client
from yt_dlp import YoutubeDL

WORKER_DIR = Path(__file__).resolve().parents[1] / "railway-worker"
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

from audio_pipeline import (  # noqa: E402
    AUDIO_PROCESSING_VERSION,
    inspect_audio_profile,
    prepare_audio as prepare_standard_audio,
    probe_audio,
)


SUPABASE_URL = os.environ.get("SUPABASE_URL", "https://cpokfffpppeigvdfbdqq.supabase.co").rstrip("/")
SERVICE_KEY = os.environ.get("TASK_SUPABASE_KEY", "")
FUNCTION_URL = f"{SUPABASE_URL}/functions/v1/music-upload"
MEDIA_BASE_URL = "https://porter-music-update-gateway.kauahenriquecarvalho09.workers.dev/media"
MAX_BYTES = 40 * 1024 * 1024
MAX_DURATION = 960
PROCESSING_VERSION = AUDIO_PROCESSING_VERSION
REPORT_PATH = Path("output/audio-v2-remediation-progress.json")
_report_lock = threading.Lock()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def probe(path: str) -> dict[str, Any]:
    return probe_audio(path, timeout=90)


def audio_profile(path: str) -> dict[str, Any]:
    profile = inspect_audio_profile(
        path,
        max_duration_seconds=MAX_DURATION,
        require_standard=True,
        timeout=360,
    )
    profile["measured_at"] = now_iso()
    return profile


def legacy_audio_profile(path: str) -> dict[str, Any]:
    profile = inspect_audio_profile(
        path,
        max_duration_seconds=MAX_DURATION,
        require_standard=False,
        timeout=360,
    )
    profile["measured_at"] = now_iso()
    return profile


def prepare_audio(source: str, workdir: str) -> tuple[str, dict[str, Any]]:
    final, profile = prepare_standard_audio(
        source,
        workdir,
        max_bytes=MAX_BYTES,
        max_duration_seconds=MAX_DURATION,
        timeout=360,
    )
    profile["measured_at"] = now_iso()
    return final, profile


def download_source(url: str, workdir: str) -> str:
    output = str(Path(workdir) / "source.%(ext)s")
    base_options = {
        "outtmpl": output,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "consoletitle": False,
        "socket_timeout": 30,
        "retries": 2,
        "fragment_retries": 2,
        "extractor_retries": 2,
        "overwrites": True,
    }
    last_error: Exception | None = None
    for audio_format in ("bestaudio/best", "234/233"):
        for partial in Path(workdir).glob("source.*"):
            if partial.is_file():
                partial.unlink()
        try:
            with YoutubeDL({**base_options, "format": audio_format}) as ydl:
                info = ydl.extract_info(url, download=True)
                requested = info.get("requested_downloads") or []
                candidates = [x.get("filepath") for x in requested if x.get("filepath")]
                candidates.append(ydl.prepare_filename(info))
            break
        except Exception as exc:
            last_error = exc
    else:
        assert last_error is not None
        raise last_error
    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
            return candidate
    files = [str(p) for p in Path(workdir).glob("source.*") if p.is_file()]
    if not files:
        raise ValueError("YOUTUBE_DOWNLOAD_MISSING")
    return max(files, key=os.path.getsize)


def download_current_track_source(client, row: dict[str, Any], workdir: str) -> str:
    """Prefer the active managed object; external/original URLs are fallbacks."""
    track_rows = (
        client.table("tracks")
        .select("storage_object_key,metadata")
        .eq("id", row["track_id"])
        .limit(1)
        .execute()
        .data
        or []
    )
    candidates: list[str] = []
    if track_rows:
        track = track_rows[0]
        object_key = str(track.get("storage_object_key") or "")
        metadata = track.get("metadata") or {}
        public_url = str(metadata.get("public_url") or "")
        if object_key.startswith("tracks/"):
            candidates.append(f"{MEDIA_BASE_URL}/{object_key}")
        if public_url:
            candidates.append(public_url)

    target = str(Path(workdir) / "current-source")
    for url in dict.fromkeys(candidates):
        try:
            with requests.get(url, stream=True, timeout=120) as response:
                response.raise_for_status()
                with open(target, "wb") as handle:
                    for chunk in response.iter_content(1024 * 1024):
                        if chunk:
                            handle.write(chunk)
            if os.path.getsize(target) > 0:
                return target
        except (OSError, requests.RequestException):
            try:
                os.remove(target)
            except OSError:
                pass

    original_url = str(row.get("source_url") or "").strip()
    if original_url:
        return download_source(original_url, workdir)
    raise RuntimeError("SOURCE_UNAVAILABLE")


def sha256_file(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def call_upload_function(payload: dict[str, Any]) -> dict[str, Any]:
    response = requests.post(
        FUNCTION_URL,
        json=payload,
        headers={"Authorization": f"Bearer {SERVICE_KEY}", "apikey": SERVICE_KEY},
        timeout=180,
    )
    try:
        body = response.json()
    except ValueError:
        body = {}
    if not response.ok:
        code = str(body.get("error") or f"HTTP_{response.status_code}")[:100]
        diagnostic = str(body.get("diagnostic") or "").replace("\r", " ").replace("\n", " ")[:500]
        error = f"{code}:{diagnostic}" if diagnostic else code
        raise RuntimeError(error)
    if not isinstance(body, dict):
        raise RuntimeError("MUSIC_UPLOAD_INVALID_RESPONSE")
    return body


def upload_prepared_audio(path: str, prepared: dict[str, Any]) -> None:
    upload_url = str(prepared.get("upload_url") or "")
    if not upload_url:
        raise RuntimeError("AUDIO_REMEDIATION_UPLOAD_URL_MISSING")
    last_error = "R2_UPLOAD_FAILED"
    for attempt in range(3):
        try:
            with open(path, "rb") as audio:
                response = requests.put(
                    upload_url,
                    data=audio,
                    headers=prepared.get("required_headers") or {},
                    timeout=600,
                )
            if response.ok:
                return
            last_error = f"R2_UPLOAD_FAILED:{response.status_code}"
            if response.status_code < 500 and response.status_code != 429:
                break
        except requests.RequestException as exc:
            last_error = f"R2_UPLOAD_FAILED:{type(exc).__name__}"
        if attempt < 2:
            time.sleep(2 ** attempt)
    raise RuntimeError(last_error)


def verify_public_object(public_url: str, size: int, mime: str) -> None:
    response = requests.get(public_url, headers={"Range": "bytes=0-1023"}, timeout=60)
    if response.status_code != 206 or not response.content:
        raise RuntimeError(f"R2_VERIFY_HTTP_{response.status_code}")
    if response.headers.get("Content-Type", "").split(";", 1)[0].lower() != mime:
        raise RuntimeError("R2_VERIFY_MIME_MISMATCH")
    content_range = response.headers.get("Content-Range", "")
    if not content_range.endswith(f"/{size}"):
        raise RuntimeError("R2_VERIFY_SIZE_MISMATCH")


def save_result(result: dict[str, Any]) -> None:
    with _report_lock:
        REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
        rows: list[dict[str, Any]] = []
        if REPORT_PATH.exists():
            try:
                rows = json.loads(REPORT_PATH.read_text(encoding="utf-8"))
            except (ValueError, OSError):
                rows = []
        rows = [row for row in rows if row.get("queue_id") != result.get("queue_id")]
        rows.append(result)
        REPORT_PATH.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")


def is_permanent_source_failure(message: str) -> bool:
    lowered = message.lower()
    return any(token in lowered for token in (
        "video unavailable", "video is unavailable", "private video", "has been removed",
        "not available in your country", "sign in to confirm your age",
        "geo-restricted", "account associated with this video has been terminated",
        "track_duration_limit_exceeded", "track_size_limit_exceeded",
        "source_unavailable", "track_loudness_invalid",
    ))


def audit_existing_as_legacy(client, row: dict[str, Any], reason: str) -> dict[str, Any]:
    track_rows = (client.table("tracks").select("metadata").eq("id", row["track_id"]).limit(1).execute().data or [])
    metadata = (track_rows[0].get("metadata") or {}) if track_rows else {}
    public_url = metadata.get("public_url")
    existing_profile = metadata.get("audio_v2") if isinstance(metadata.get("audio_v2"), dict) else {}
    profile = dict(existing_profile)
    if public_url:
        try:
            with tempfile.TemporaryDirectory(prefix="porter-audio-legacy-") as workdir:
                target = str(Path(workdir) / "legacy-source")
                with requests.get(public_url, stream=True, timeout=120) as response:
                    response.raise_for_status()
                    with open(target, "wb") as handle:
                        for chunk in response.iter_content(1024 * 1024):
                            if chunk:
                                handle.write(chunk)
                profile = legacy_audio_profile(target)
        except (OSError, requests.RequestException, ValueError):
            pass
    return client.rpc("worker_mark_audio_legacy_reviewed", {
        "p_queue_id": row["id"], "p_reason": reason[:500], "p_audio_profile": profile,
    }).execute().data


def process_one(row: dict[str, Any]) -> dict[str, Any]:
    started = time.monotonic()
    result: dict[str, Any] = {
        "queue_id": row["id"], "track_id": row["track_id"], "status": "failed",
        "started_at": now_iso(),
    }
    client = create_client(SUPABASE_URL, SERVICE_KEY)
    try:
        with tempfile.TemporaryDirectory(prefix="porter-audio-v2-") as workdir:
            source = download_current_track_source(client, row, workdir)
            final, profile = prepare_audio(source, workdir)
            size = os.path.getsize(final)
            digest = sha256_file(final)
            prepared = call_upload_function({
                "action": "remediation_prepare", "queue_id": row["id"],
                "sha256": digest, "extension": profile["extension"],
                "mime": profile["mime_type"], "size_bytes": size,
            })
            if prepared.get("status") == "already_completed" or prepared.get("already_completed"):
                result.update(status="validated", idempotent=True)
            else:
                object_key = str(prepared["object_key"])
                public_url = f"{MEDIA_BASE_URL}/{object_key}"
                upload_prepared_audio(final, prepared)
                verify_public_object(public_url, size, profile["mime_type"])
                completed = call_upload_function({
                    "action": "remediation_complete", "queue_id": row["id"],
                    "object_key": object_key, "sha256": digest,
                    "mime": profile["mime_type"], "size_bytes": size,
                    "audio_profile": profile,
                })
                result.update(status="validated", object_key=object_key, size_bytes=size,
                              codec=profile["codec"], loudness_lufs=profile["loudness_lufs"],
                              true_peak_dbfs=profile["true_peak_dbfs"], response=completed.get("status"))
    except Exception as exc:  # noqa: BLE001
        message = str(exc).replace(SERVICE_KEY, "[redacted]")[:1000]
        code = message.split(":", 1)[0][:100] or "AUDIO_REMEDIATION_FAILED"
        if is_permanent_source_failure(message):
            try:
                audit_existing_as_legacy(client, row, message)
                result.update(status="legacy_reviewed", error_code="SOURCE_UNAVAILABLE", error=message)
            except Exception as legacy_exc:  # noqa: BLE001
                message = f"{message}; legacy audit failed: {legacy_exc}"[:1000]
                client.rpc("worker_fail_audio_remediation", {
                    "p_queue_id": row["id"], "p_error_code": code, "p_error_message": message,
                }).execute()
                result.update(error_code=code, error=message)
        else:
            try:
                client.rpc("worker_fail_audio_remediation", {
                    "p_queue_id": row["id"], "p_error_code": code, "p_error_message": message,
                }).execute()
            except Exception:
                pass
            result.update(error_code=code, error=message)
    result["duration_seconds"] = round(time.monotonic() - started, 2)
    result["finished_at"] = now_iso()
    save_result(result)
    print(json.dumps(result, ensure_ascii=False), flush=True)
    return result


def drain_replaced_object_deletions(client) -> int:
    """Delete only unreferenced superseded objects through the safe Edge route."""
    for _attempt in range(3):
        rows = (
            client.table("audio_replaced_object_deletions")
            .select("id,status")
            .in_("status", ["queued", "deleting", "error"])
            .order("created_at")
            .limit(100)
            .execute()
            .data
            or []
        )
        if not rows:
            return 0
        for deletion in rows:
            try:
                call_upload_function({
                    "action": "remediation_cleanup",
                    "deletion_id": deletion["id"],
                })
            except Exception as exc:  # noqa: BLE001
                safe_error = str(exc).replace(SERVICE_KEY, "[redacted]")[:300]
                print(json.dumps({
                    "event": "cleanup_retry", "deletion_id": deletion["id"],
                    "error": safe_error,
                }, ensure_ascii=False), flush=True)
    remaining = (
        client.table("audio_replaced_object_deletions")
        .select("id")
        .in_("status", ["queued", "deleting", "error"])
        .execute()
        .data
        or []
    )
    return len(remaining)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, default=0, help="0 processes every pending row")
    parser.add_argument("--workers", type=int, default=2)
    args = parser.parse_args()
    if not SERVICE_KEY:
        raise SystemExit("TASK_SUPABASE_KEY is required")
    client = create_client(SUPABASE_URL, SERVICE_KEY)
    query = (client.table("audio_remediation_queue")
             .select("id,track_id,source_url,status,attempts,updated_at")
             .in_("status", ["queued", "failed", "processing"])
             .order("updated_at", desc=True))
    rows = query.execute().data or []
    if args.limit > 0:
        rows = rows[:args.limit]
    print(json.dumps({"event": "start", "pending": len(rows), "workers": args.workers}), flush=True)
    results: list[dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=max(1, min(args.workers, 3))) as pool:
        futures = [pool.submit(process_one, row) for row in rows]
        for future in as_completed(futures):
            results.append(future.result())
    cleanup_pending = drain_replaced_object_deletions(client)
    summary = {
        "event": "finished", "total": len(results),
        "validated": sum(r["status"] == "validated" for r in results),
        "legacy_reviewed": sum(r["status"] == "legacy_reviewed" for r in results),
        "failed": sum(r["status"] not in {"validated", "legacy_reviewed"} for r in results),
        "cleanup_pending": cleanup_pending,
    }
    print(json.dumps(summary), flush=True)
    return 0 if summary["failed"] == 0 and cleanup_pending == 0 else 2


if __name__ == "__main__":
    raise SystemExit(main())
