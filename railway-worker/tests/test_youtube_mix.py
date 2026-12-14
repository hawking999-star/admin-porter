import unittest
from unittest.mock import MagicMock, patch

from test_async_processing import load_worker_module


class YoutubeMixTests(unittest.TestCase):
    def test_mix_preserves_seed_and_bounds_extraction(self):
        worker = load_worker_module()
        downloader = MagicMock()
        downloader.__enter__.return_value = downloader
        downloader.extract_info.return_value = {"entries": [
            {"id": "hQf7MeBTR2E", "title": "Seed", "duration": 180}
        ]}
        with patch.object(worker, "YoutubeDL", return_value=downloader) as factory:
            entries, skipped = worker.list_playlist_entries(
                "https://youtu.be/hQf7MeBTR2E?list=RDhQf7MeBTR2E&start_radio=1"
            )
        self.assertEqual(factory.call_args.args[0]["playlistend"], worker.MAX_TRACKS)
        self.assertEqual(factory.call_args.args[0]["extract_flat"], "in_playlist")
        downloader.extract_info.assert_called_once_with(
            "https://www.youtube.com/watch?v=hQf7MeBTR2E&list=RDhQf7MeBTR2E", download=False
        )
        self.assertEqual(entries[0]["id"], "hQf7MeBTR2E")
        self.assertEqual(skipped, [])

    def test_seedless_mix_is_rejected_before_network(self):
        worker = load_worker_module()
        with patch.object(worker, "YoutubeDL") as factory:
            with self.assertRaisesRegex(ValueError, "INVALID_URL"):
                worker.list_playlist_entries("https://youtube.com/playlist?list=RDexample")
        factory.assert_not_called()


if __name__ == "__main__":
    unittest.main()
