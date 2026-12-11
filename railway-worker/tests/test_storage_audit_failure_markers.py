import unittest
from unittest.mock import MagicMock, Mock, patch

from botocore.exceptions import ClientError

from test_async_processing import load_worker_module


class StorageAuditFailureMarkerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.worker = load_worker_module(R2_PUBLIC_BASE_URL="https://current-r2.example")

    def test_missing_object_is_persisted_as_an_audit_failure(self):
        rows = [{
            "id": "missing-track",
            "storage_object_key": "tracks/missing.opus",
            "metadata": {
                "public_url": "https://current-r2.example/tracks/missing.opus",
                "size_bytes": 1234,
                "storage_checked_at": "2026-12-01T00:00:00+00:00",
                "audio_v2": {},
            },
        }]
        query = MagicMock()
        query.select.return_value = query
        query.eq.return_value = query
        query.order.return_value = query
        query.range.return_value = query
        query.update.return_value = query
        query.execute.side_effect = [Mock(data=rows), Mock(data=[])]
        audit_client = Mock()
        audit_client.table.return_value = query
        missing = ClientError(
            {
                "Error": {"Code": "404", "Message": "Not Found"},
                "ResponseMetadata": {"HTTPStatusCode": 404},
            },
            "HeadObject",
        )

        with (
            patch.object(self.worker.s3, "head_object", side_effect=missing),
            patch.object(self.worker, "log"),
        ):
            self.worker.refresh_storage_sizes(audit_client)

        metadata = query.update.call_args.args[0]["metadata"]
        self.assertEqual(metadata["storage_audit_error"], "OBJECT_NOT_FOUND")
        self.assertEqual(metadata["last_known_size_bytes"], 1234)
        self.assertIn("storage_audit_failed_at", metadata)
        self.assertNotIn("size_bytes", metadata)
        self.assertNotIn("storage_checked_at", metadata)


if __name__ == "__main__":
    unittest.main()
