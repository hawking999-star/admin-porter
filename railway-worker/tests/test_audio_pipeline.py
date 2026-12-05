import os
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import audio_pipeline
from audio_pipeline import (
    AUDIO_TARGET_BITRATE,
    AUDIO_TARGET_CHANNELS,
    AUDIO_TARGET_LUFS,
    AUDIO_TARGET_SAMPLE_RATE,
    AUDIO_TARGET_TRUE_PEAK_DBTP,
    prepare_audio,
)


FFMPEG = shutil.which("ffmpeg")
FFPROBE = shutil.which("ffprobe")


@unittest.skipUnless(FFMPEG and FFPROBE, "FFmpeg and FFprobe are required")
class AudioPipelineIntegrationTests(unittest.TestCase):
    def generate_tone(self, path, *output_args, sample_rate=44100, volume="0.2"):
        subprocess.run(
            [
                FFMPEG,
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                f"sine=frequency=997:sample_rate={sample_rate}:duration=1.2",
                "-af",
                f"volume={volume}",
                *output_args,
                path,
            ],
            check=True,
            capture_output=True,
        )

    def standardize(self, source, workdir):
        return prepare_audio(
            source,
            workdir,
            max_bytes=40 * 1024 * 1024,
            max_duration_seconds=15 * 60,
            timeout=90,
        )

    def assert_standard_profile(self, output_path, profile):
        self.assertTrue(output_path.endswith(".opus"))
        self.assertGreater(os.path.getsize(output_path), 0)
        self.assertEqual(profile["processing_version"], "audio-v2")
        self.assertEqual(profile["processing_revision"], 3)
        self.assertEqual(profile["codec"], "opus")
        self.assertEqual(profile["container"], "ogg")
        self.assertEqual(profile["mime_type"], "audio/ogg")
        self.assertEqual(profile["target_bitrate"], AUDIO_TARGET_BITRATE)
        self.assertEqual(profile["bitrate_mode"], "vbr")
        self.assertEqual(profile["sample_rate"], AUDIO_TARGET_SAMPLE_RATE)
        self.assertEqual(profile["channels"], AUDIO_TARGET_CHANNELS)
        self.assertAlmostEqual(profile["loudness_lufs"], AUDIO_TARGET_LUFS, delta=0.5)
        self.assertLessEqual(profile["true_peak_dbtp"], AUDIO_TARGET_TRUE_PEAK_DBTP)
        self.assertEqual(profile["loudness_gain_db"], 0.0)
        self.assertEqual(profile["equalization"], "neutral")
        self.assertTrue(profile["clipping_protection"])
        self.assertTrue(profile["standard_compliant"])

    def test_all_accepted_input_formats_become_revision3_ogg_opus(self):
        formats = {
            "mp3": ["-codec:a", "libmp3lame"],
            "m4a": ["-codec:a", "aac"],
            "aac": ["-codec:a", "aac", "-f", "adts"],
            "ogg": ["-codec:a", "libvorbis"],
            "opus": ["-codec:a", "libopus", "-f", "opus"],
            "webm": ["-codec:a", "libopus", "-f", "webm"],
            "wav": ["-codec:a", "pcm_s16le"],
            "flac": ["-codec:a", "flac"],
        }
        with tempfile.TemporaryDirectory(prefix="ptm-audio-formats-") as workdir:
            for extension, output_args in formats.items():
                with self.subTest(extension=extension):
                    source = os.path.join(workdir, f"source-{extension}.{extension}")
                    self.generate_tone(source, *output_args)
                    output_path, profile = self.standardize(source, workdir)
                    self.assertNotEqual(os.path.abspath(source), os.path.abspath(output_path))
                    self.assert_standard_profile(output_path, profile)

    def test_96khz_multichannel_and_hot_audio_is_downmixed_safely(self):
        with tempfile.TemporaryDirectory(prefix="ptm-audio-multichannel-") as workdir:
            source = os.path.join(workdir, "source-96khz-51.wav")
            subprocess.run(
                [
                    FFMPEG,
                    "-y",
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=440:sample_rate=96000:duration=1.2",
                    "-filter_complex",
                    "[0:a]volume=4,pan=5.1|FL=c0|FR=c0|FC=c0|LFE=c0|BL=c0|BR=c0[a]",
                    "-map",
                    "[a]",
                    "-codec:a",
                    "pcm_s24le",
                    source,
                ],
                check=True,
                capture_output=True,
            )
            output_path, profile = self.standardize(source, workdir)
            self.assert_standard_profile(output_path, profile)

    def test_silence_and_corrupt_inputs_are_rejected_without_output_fallback(self):
        with tempfile.TemporaryDirectory(prefix="ptm-audio-invalid-") as workdir:
            silent = os.path.join(workdir, "silent.wav")
            subprocess.run(
                [
                    FFMPEG,
                    "-y",
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "anullsrc=r=48000:cl=stereo:d=1.2",
                    silent,
                ],
                check=True,
                capture_output=True,
            )
            with self.assertRaisesRegex(ValueError, "TRACK_LOUDNESS_INVALID"):
                self.standardize(silent, workdir)

            corrupt = os.path.join(workdir, "corrupt.mp3")
            with open(corrupt, "wb") as handle:
                handle.write(b"not an audio stream")
            with self.assertRaises(subprocess.CalledProcessError):
                self.standardize(corrupt, workdir)
            self.assertFalse(os.path.exists(os.path.join(workdir, "corrupt-audio-v2.opus")))


class AudioPipelineRetryTests(unittest.TestCase):
    def test_clamps_positive_measured_loudness_to_ffmpeg_range(self):
        measurement = {
            "input_i": "1.07",
            "input_tp": "7.95",
            "input_lra": "1.30",
            "input_thresh": "-8.93",
            "target_offset": "0.0",
        }

        audio_filter = audio_pipeline._loudnorm_filter(measurement)

        self.assertIn("measured_I=0.0", audio_filter)
        self.assertNotIn("measured_I=1.07", audio_filter)

    def test_opus_overshoot_is_attenuated_once_before_final_validation(self):
        first_pass = {
            "input_i": "-12.0",
            "input_tp": "-0.5",
            "input_lra": "4.0",
            "input_thresh": "-22.0",
            "target_offset": "0.0",
        }
        overshoot = {**first_pass, "input_tp": "-1.4"}
        final_profile = {
            "processing_revision": 3,
            "standard_compliant": True,
            "codec": "opus",
        }
        with tempfile.TemporaryDirectory(prefix="ptm-audio-retry-") as workdir:
            source = os.path.join(workdir, "source.wav")
            with open(source, "wb") as handle:
                handle.write(b"source")

            def fake_encode(_source, destination, _measurement, **_kwargs):
                with open(destination, "wb") as handle:
                    handle.write(b"encoded")

            with (
                patch.object(audio_pipeline, "probe_audio", return_value={
                    "streams": [{"codec_name": "pcm_s16le"}],
                    "format": {"duration": "10"},
                }),
                patch.object(audio_pipeline, "measure_loudness", side_effect=[first_pass, overshoot]),
                patch.object(audio_pipeline, "_encode_opus", side_effect=fake_encode) as encode,
                patch.object(audio_pipeline, "inspect_audio_profile", return_value=final_profile),
            ):
                _output, profile = prepare_audio(
                    source,
                    workdir,
                    max_bytes=40 * 1024 * 1024,
                    max_duration_seconds=900,
                )

        self.assertEqual(encode.call_count, 2)
        self.assertEqual(encode.call_args_list[0].kwargs.get("attenuation_db", 0), 0)
        self.assertTrue(encode.call_args_list[1].kwargs["force_dynamic"])
        self.assertTrue(encode.call_args_list[1].kwargs["safety_limiter"])
        self.assertEqual(profile, final_profile)

    def test_reencodes_when_loudness_drift_exceeds_tolerance(self):
        with tempfile.TemporaryDirectory() as workdir:
            source = os.path.join(workdir, "source.wav")
            with open(source, "wb") as handle:
                handle.write(b"source")
            source_measurement = {
                "input_i": "-7.82",
                "input_tp": "2.24",
                "input_lra": "11.80",
                "input_thresh": "-18.54",
                "target_offset": "-1.82",
            }
            encoded_measurements = [
                {
                    "input_i": "-18.54",
                    "input_tp": "-5.97",
                    "input_lra": "4.0",
                    "input_thresh": "-28.0",
                    "target_offset": "0.0",
                },
            ]

            def fake_encode(_source, destination, _measurement, **_kwargs):
                with open(destination, "wb") as handle:
                    handle.write(b"encoded")

            profile = {
                "processing_revision": 3,
                "standard_compliant": True,
            }
            with (
                patch.object(audio_pipeline, "probe_audio", return_value={"format": {"duration": "10"}}),
                patch.object(audio_pipeline, "measure_loudness", side_effect=[source_measurement, *encoded_measurements]),
                patch.object(audio_pipeline, "_encode_opus", side_effect=fake_encode) as encode,
                patch.object(audio_pipeline, "inspect_audio_profile", return_value=profile),
            ):
                _output, returned_profile = prepare_audio(
                    source,
                    workdir,
                    max_bytes=1024,
                    max_duration_seconds=60,
                )

        self.assertEqual(returned_profile, profile)
        self.assertEqual(len(encode.call_args_list), 2)
        self.assertAlmostEqual(encode.call_args_list[1].kwargs["gain_db"], 0.54, places=3)
        self.assertEqual(encode.call_args_list[1].kwargs["attenuation_db"], 0.0)

    def test_uses_dynamic_limiter_when_loudness_boost_has_no_peak_headroom(self):
        source_measurement = {
            "input_i": "-18.02",
            "input_tp": "-2.76",
            "input_lra": "12.0",
            "input_thresh": "-28.68",
            "target_offset": "0.6",
        }
        encoded_measurement = {
            "input_i": "-18.58",
            "input_tp": "-2.30",
            "input_lra": "8.0",
            "input_thresh": "-28.0",
            "target_offset": "0.0",
        }
        final_profile = {"processing_revision": 3, "standard_compliant": True}
        with tempfile.TemporaryDirectory() as workdir:
            source = os.path.join(workdir, "source.opus")
            with open(source, "wb") as handle:
                handle.write(b"source")

            def fake_encode(_source, destination, _measurement, **_kwargs):
                with open(destination, "wb") as handle:
                    handle.write(b"encoded")

            with (
                patch.object(audio_pipeline, "probe_audio", return_value={"format": {"duration": "10"}}),
                patch.object(audio_pipeline, "measure_loudness", side_effect=[source_measurement, encoded_measurement]),
                patch.object(audio_pipeline, "_encode_opus", side_effect=fake_encode) as encode,
                patch.object(audio_pipeline, "inspect_audio_profile", return_value=final_profile),
            ):
                _output, profile = prepare_audio(
                    source,
                    workdir,
                    max_bytes=1024,
                    max_duration_seconds=60,
                )

        self.assertEqual(profile, final_profile)
        self.assertTrue(encode.call_args_list[1].kwargs["force_dynamic"])
        self.assertTrue(encode.call_args_list[1].kwargs["safety_limiter"])


if __name__ == "__main__":
    unittest.main()
