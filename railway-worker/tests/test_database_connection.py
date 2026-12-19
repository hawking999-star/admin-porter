import json
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import MagicMock, Mock, patch

import supabase as supabase_package

from test_async_processing import load_worker_module


class DatabaseConnectionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.worker = load_worker_module()

    def test_threads_share_the_client_over_http1(self):
        seen = []

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self):  # noqa: N802
                seen.append((self.request_version, self.path, self.headers.get("apikey")))
                body = json.dumps([{"id": self.path}]).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with (
                patch.object(self.worker, "SUPABASE_URL", f"http://127.0.0.1:{server.server_port}"),
                patch.object(self.worker, "SUPABASE_SERVICE_ROLE_KEY", "test-service-role"),
                patch.object(self.worker, "create_client", supabase_package.create_client),
            ):
                client = self.worker.create_database_client()

            def read(index):
                return client.table("download_jobs").select("id").eq("id", index).execute().data

            with ThreadPoolExecutor(max_workers=8) as pool:
                results = list(pool.map(read, range(200)))
        finally:
            server.shutdown()
            server.server_close()

        self.assertEqual(len(seen), 200)
        self.assertEqual({version for version, _, _ in seen}, {"HTTP/1.1"})
        self.assertEqual({key for _, _, key in seen}, {"test-service-role"})
        for index, rows in enumerate(results):
            self.assertTrue(rows[0]["id"].startswith("/rest/v1/download_jobs?"))
            self.assertTrue(rows[0]["id"].endswith(f"id=eq.{index}"))

    def _fail(self, *, attempts, before, now):
        query = MagicMock()
        for method in ("select", "eq", "limit"):
            getattr(query, method).return_value = query
        query.execute.return_value = Mock(data=[{"completed": now}])
        with (
            patch.object(self.worker, "supabase", Mock(table=Mock(return_value=query))),
            patch.object(self.worker, "update_job") as update_job,
        ):
            self.worker.fail_job(
                {"id": "job-1", "playlist_id": "playlist-1", "attempts": attempts, "completed": before},
                RuntimeError("IMPORTER_TRANSIENT: connection reset"),
            )
        return update_job.call_args.kwargs

    def test_third_drop_after_progress_keeps_the_playlist_in_the_queue(self):
        fields = self._fail(attempts=3, before=54, now=83)
        self.assertEqual(fields["status"], "queued")
        self.assertEqual(fields["attempts"], 1)

    def test_third_drop_without_progress_stops(self):
        fields = self._fail(attempts=3, before=83, now=83)
        self.assertEqual(fields["status"], "error")


if __name__ == "__main__":
    unittest.main()
