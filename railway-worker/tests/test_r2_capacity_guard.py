import os
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from test_async_processing import load_worker_module


class R2CapacityGuardTests(unittest.TestCase):
    def test_upload_is_rejected_before_writing_past_the_cap(self):
        worker = load_worker_module(R2_MAX_BUCKET_BYTES="100")
        paginator = MagicMock()
        paginator.paginate.return_value = [{"Contents": [{"Size": 90}]}]

        with tempfile.NamedTemporaryFile(delete=False) as audio:
            audio.write(b"12345678901")
            path = audio.name

        try:
            with (
                patch.object(worker.s3, "get_paginator", return_value=paginator),
                patch.object(worker.s3, "upload_file") as upload_file,
            ):
                with self.assertRaisesRegex(ValueError, "R2_STORAGE_CAPACITY_LIMIT"):
                    worker.upload_to_r2(path, "tracks/test.mp3", "audio/mpeg")
            upload_file.assert_not_called()
        finally:
            os.unlink(path)

    def test_upload_stays_available_below_the_cap(self):
        worker = load_worker_module(R2_MAX_BUCKET_BYTES="100")
        paginator = MagicMock()
        paginator.paginate.return_value = [{"Contents": [{"Size": 80}]}]

        with tempfile.NamedTemporaryFile(delete=False) as audio:
            audio.write(b"1234567890")
            path = audio.name

        try:
            with (
                patch.object(worker.s3, "get_paginator", return_value=paginator),
                patch.object(worker.s3, "upload_file") as upload_file,
            ):
                worker.upload_to_r2(path, "tracks/test.mp3", "audio/mpeg")
            upload_file.assert_called_once()
        finally:
            os.unlink(path)

    def test_zero_disables_the_operational_cap(self):
        worker = load_worker_module(R2_MAX_BUCKET_BYTES="0")

        with tempfile.NamedTemporaryFile(delete=False) as audio:
            audio.write(b"1234567890")
            path = audio.name

        try:
            with (
                patch.object(worker.s3, "get_paginator") as get_paginator,
                patch.object(worker.s3, "upload_file") as upload_file,
            ):
                worker.upload_to_r2(path, "tracks/test.mp3", "audio/mpeg")
            get_paginator.assert_not_called()
            upload_file.assert_called_once()
        finally:
            os.unlink(path)

    def test_configured_cap_is_not_silently_clamped(self):
        worker = load_worker_module(R2_MAX_BUCKET_BYTES="20000000000")
        self.assertEqual(worker.R2_MAX_BUCKET_BYTES, 20_000_000_000)


if __name__ == "__main__":
    unittest.main()
