"""Canonical Porter Music audio processing pipeline.

Every production audio object produced by revision 3 is an Ogg Opus file with
the same loudness, peak, sample-rate and channel contract.  This module is kept
free of application/database concerns so the Railway worker and the local
remediation tool can use the exact same FFmpeg implementation.
"""

from __future__ import annotations

import json
import math
import os
import re
import subprocess
from pathlib import Path
from typing import Any


AUDIO_PROCESSING_VERSION = "audio-v2"
AUDIO_PROCESSING_REVISION = 3
AUDIO_EXTENSION = "opus"
AUDIO_MIME_TYPE = "audio/ogg"
AUDIO_CODEC = "opus"
AUDIO_CONTAINER = "ogg"
AUDIO_TARGET_BITRATE = 192_000
AUDIO_TARGET_LUFS = -18.0
AUDIO_TARGET_TRUE_PEAK_DBTP = -2.0
AUDIO_TARGET_LRA = 11.0
AUDIO_TARGET_SAMPLE_RATE = 48_000
AUDIO_TARGET_CHANNELS = 2
AUDIO_LOUDNESS_TOLERANCE = 0.5
AUDIO_CORRECTION_HEADROOM_DB = 0.2
# The corrective pass limits samples below the public true-peak ceiling because
# Opus can reintroduce a small inter-sample overshoot during encoding.
AUDIO_LIMITER_CEILING_DB = -2.5


def _run(command: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        command,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=True,
    )


def probe_audio(path: str, *, timeout: int = 90) -> dict[str, Any]:
    result = _run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=codec_name,sample_rate,channels,bit_rate:format=format_name,duration,bit_rate",
            "-of",
            "json",
            path,
        ],
        timeout,
    )
    payload = json.loads(result.stdout or "{}")
    if not payload.get("streams"):
        raise ValueError("TRACK_AUDIO_STREAM_MISSING")
    return payload


def _finite(measurement: dict[str, Any], name: str) -> float | None:
    try:
        value = float(measurement.get(name))
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def measure_loudness(path: str, *, timeout: int = 360) -> dict[str, Any]:
    result = _run(
        [
            "ffmpeg",
            "-hide_banner",
            "-nostats",
            "-i",
            path,
            "-vn",
            "-af",
            (
                f"aformat=sample_rates={AUDIO_TARGET_SAMPLE_RATE}:channel_layouts=stereo,"
                f"loudnorm=I={AUDIO_TARGET_LUFS:g}:"
                f"TP={AUDIO_TARGET_TRUE_PEAK_DBTP:g}:"
                f"LRA={AUDIO_TARGET_LRA:g}:print_format=json"
            ),
            "-f",
            "null",
            "-",
        ],
        timeout,
    )
    matches = re.findall(r"\{[\s\S]*?\}", result.stderr or "")
    if not matches:
        raise ValueError("TRACK_LOUDNESS_MEASUREMENT_MISSING")
    measurement = json.loads(matches[-1])
    required = ("input_i", "input_tp", "input_lra", "input_thresh", "target_offset")
    if any(_finite(measurement, field) is None for field in required):
        raise ValueError("TRACK_LOUDNESS_INVALID")
    return measurement


def _loudnorm_filter(
    measurement: dict[str, Any],
    attenuation_db: float = 0.0,
    gain_db: float = 0.0,
    force_dynamic: bool = False,
    safety_limiter: bool = False,
) -> str:
    values = {
        field: _finite(measurement, field)
        for field in ("input_i", "input_tp", "input_lra", "input_thresh", "target_offset")
    }
    if any(value is None for value in values.values()):
        raise ValueError("TRACK_LOUDNESS_INVALID")
    # FFmpeg accepts measured_I only in the inclusive range [-99, 0]. Some
    # legacy floating-point sources are already amplified above 0 LUFS and can
    # legitimately report a positive integrated value. Capping the measured
    # value at 0 keeps the second pass valid; the final measurement and the
    # single corrective retry still enforce the revision 3 output contract.
    measured_i = min(values["input_i"], 0.0)
    audio_filter = (
        f"aformat=sample_rates={AUDIO_TARGET_SAMPLE_RATE}:channel_layouts=stereo,"
        f"loudnorm=I={AUDIO_TARGET_LUFS:g}:TP={AUDIO_TARGET_TRUE_PEAK_DBTP:g}:"
        f"LRA={AUDIO_TARGET_LRA:g}:"
        f"measured_I={measured_i}:measured_TP={values['input_tp']}:"
        f"measured_LRA={values['input_lra']}:measured_thresh={values['input_thresh']}:"
        f"offset={values['target_offset']}:"
        f"linear={'false' if force_dynamic else 'true'}:print_format=json"
    )
    adjustment_db = gain_db - attenuation_db
    if abs(adjustment_db) > 0.0005:
        audio_filter += f",volume={adjustment_db:+.3f}dB"
    if safety_limiter:
        limiter_ceiling = 10 ** (AUDIO_LIMITER_CEILING_DB / 20)
        audio_filter += (
            f",alimiter=limit={limiter_ceiling:.6f}:"
            "attack=5:release=50:level=false"
        )
    return audio_filter


def _encode_opus(
    source: str,
    destination: str,
    measurement: dict[str, Any],
    *,
    attenuation_db: float = 0.0,
    gain_db: float = 0.0,
    force_dynamic: bool = False,
    safety_limiter: bool = False,
    timeout: int = 360,
) -> None:
    _run(
        [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-i",
            source,
            "-map",
            "0:a:0",
            "-vn",
            "-sn",
            "-dn",
            "-af",
            _loudnorm_filter(
                measurement,
                attenuation_db,
                gain_db,
                force_dynamic,
                safety_limiter,
            ),
            "-ar",
            str(AUDIO_TARGET_SAMPLE_RATE),
            "-ac",
            str(AUDIO_TARGET_CHANNELS),
            "-codec:a",
            "libopus",
            "-b:a",
            f"{AUDIO_TARGET_BITRATE // 1000}k",
            "-vbr",
            "on",
            "-compression_level",
            "10",
            "-application",
            "audio",
            "-map_metadata",
            "-1",
            "-map_chapters",
            "-1",
            "-metadata",
            "encoder=",
            "-f",
            "opus",
            destination,
        ],
        timeout,
    )


def inspect_audio_profile(
    path: str,
    *,
    max_duration_seconds: int,
    require_standard: bool,
    timeout: int = 360,
) -> dict[str, Any]:
    payload = probe_audio(path, timeout=min(timeout, 90))
    stream = payload["streams"][0]
    format_info = payload.get("format") or {}
    codec = str(stream.get("codec_name") or "").lower()
    formats = {item.strip() for item in str(format_info.get("format_name") or "").lower().split(",")}
    duration = float(format_info.get("duration") or 0)
    if duration <= 0:
        raise ValueError("TRACK_DURATION_UNKNOWN")
    if duration > max_duration_seconds:
        raise ValueError("TRACK_DURATION_LIMIT_EXCEEDED")

    measurement = measure_loudness(path, timeout=timeout)
    loudness_lufs = _finite(measurement, "input_i")
    true_peak_dbfs = _finite(measurement, "input_tp")
    sample_rate = int(stream.get("sample_rate") or 0) or None
    channels = int(stream.get("channels") or 0) or None
    is_ogg = "ogg" in formats
    standard_compliant = bool(
        codec == AUDIO_CODEC
        and is_ogg
        and sample_rate == AUDIO_TARGET_SAMPLE_RATE
        and channels == AUDIO_TARGET_CHANNELS
        and loudness_lufs is not None
        and abs(loudness_lufs - AUDIO_TARGET_LUFS) <= AUDIO_LOUDNESS_TOLERANCE
        and true_peak_dbfs is not None
        and true_peak_dbfs <= AUDIO_TARGET_TRUE_PEAK_DBTP
    )
    if require_standard and not standard_compliant:
        raise ValueError("TRACK_AUDIO_STANDARD_MISMATCH")

    if codec == "mp3":
        extension, mime, container = "mp3", "audio/mpeg", "mp3"
    elif codec == "aac":
        extension, mime, container = "m4a", "audio/mp4", "m4a"
    elif codec == "opus":
        extension, mime, container = (
            (AUDIO_EXTENSION, AUDIO_MIME_TYPE, AUDIO_CONTAINER)
            if is_ogg
            else ("webm", "audio/webm", "webm")
        )
    elif codec == "vorbis":
        extension, mime, container = "ogg", "audio/ogg", "ogg"
    elif codec == "flac":
        extension, mime, container = "flac", "audio/flac", "flac"
    elif codec.startswith("pcm_"):
        extension, mime, container = "wav", "audio/wav", "wav"
    else:
        raise ValueError(f"TRACK_CODEC_UNSUPPORTED:{codec or 'unknown'}")

    measured_bitrate = int(stream.get("bit_rate") or format_info.get("bit_rate") or 0) or None
    profile = {
        "processing_version": AUDIO_PROCESSING_VERSION if require_standard else "legacy",
        "processing_revision": AUDIO_PROCESSING_REVISION if require_standard else 0,
        "codec": codec,
        "container": container,
        "extension": extension,
        "mime_type": mime,
        "bitrate": measured_bitrate,
        "target_bitrate": AUDIO_TARGET_BITRATE if require_standard else None,
        "bitrate_mode": "vbr" if require_standard else None,
        "sample_rate": sample_rate,
        "channels": channels,
        "duration_seconds": duration,
        "loudness_lufs": loudness_lufs,
        "true_peak_dbfs": true_peak_dbfs,
        "true_peak_dbtp": true_peak_dbfs,
        "normalization_target_lufs": AUDIO_TARGET_LUFS if require_standard else None,
        "true_peak_target_dbtp": AUDIO_TARGET_TRUE_PEAK_DBTP if require_standard else None,
        "loudness_gain_db": 0.0 if require_standard else None,
        "equalization": "neutral" if require_standard else None,
        "clipping_protection": bool(require_standard),
        "automatic_gain": "controlled" if require_standard else None,
        "standard_compliant": standard_compliant,
        "audit_status": "validated" if require_standard else "legacy_reviewed",
    }
    return profile


def prepare_audio(
    source: str,
    workdir: str,
    *,
    max_bytes: int,
    max_duration_seconds: int,
    timeout: int = 360,
) -> tuple[str, dict[str, Any]]:
    source_probe = probe_audio(source, timeout=min(timeout, 90))
    duration = float((source_probe.get("format") or {}).get("duration") or 0)
    if duration <= 0:
        raise ValueError("TRACK_DURATION_UNKNOWN")
    if duration > max_duration_seconds:
        raise ValueError("TRACK_DURATION_LIMIT_EXCEEDED")

    measurement = measure_loudness(source, timeout=timeout)
    destination = str(Path(workdir) / f"{Path(source).stem}-audio-v2.opus")
    _encode_opus(source, destination, measurement, timeout=timeout)
    if not os.path.isfile(destination) or os.path.getsize(destination) <= 0:
        raise ValueError("TRACK_AUDIO_INVALID")

    encoded_measurement = measure_loudness(destination, timeout=timeout)
    encoded_loudness = _finite(encoded_measurement, "input_i")
    encoded_peak = _finite(encoded_measurement, "input_tp")
    if encoded_loudness is None or encoded_peak is None:
        raise ValueError("TRACK_LOUDNESS_INVALID")

    loudness_outside_tolerance = (
        abs(encoded_loudness - AUDIO_TARGET_LUFS) > AUDIO_LOUDNESS_TOLERANCE
    )
    peak_outside_limit = encoded_peak > AUDIO_TARGET_TRUE_PEAK_DBTP
    if loudness_outside_tolerance or peak_outside_limit:
        loudness_correction_db = AUDIO_TARGET_LUFS - encoded_loudness
        corrected_peak_db = encoded_peak + max(0.0, loudness_correction_db)
        correction_has_peak_headroom = (
            corrected_peak_db
            <= AUDIO_TARGET_TRUE_PEAK_DBTP - AUDIO_CORRECTION_HEADROOM_DB
        )
        if not peak_outside_limit and correction_has_peak_headroom:
            _encode_opus(
                source,
                destination,
                measurement,
                attenuation_db=max(0.0, -loudness_correction_db),
                gain_db=max(0.0, loudness_correction_db),
                timeout=timeout,
            )
        else:
            _encode_opus(
                source,
                destination,
                measurement,
                force_dynamic=True,
                safety_limiter=True,
                timeout=timeout,
            )

    size = os.path.getsize(destination)
    if size > max_bytes:
        raise ValueError("TRACK_SIZE_LIMIT_EXCEEDED")
    profile = inspect_audio_profile(
        destination,
        max_duration_seconds=max_duration_seconds,
        require_standard=True,
        timeout=timeout,
    )
    return destination, profile
