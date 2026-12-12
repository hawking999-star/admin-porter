import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const migration = readFileSync(fileURLToPath(new URL(
  "../supabase/migrations/20261212224000_preserve_music_upload_source_identity.sql",
  import.meta.url,
)), "utf8");

test("music upload tasks expose the request source identity to the worker", () => {
  for (const field of ["source_track_id", "source_url", "album", "isrc"]) {
    assert.match(migration, new RegExp(`'${field}'`));
  }
  assert.match(migration, /item\.metadata\s*->>\s*'isrc'/);
  assert.match(migration, /item\.metadata\s*->>\s*'spotify_isrc'/);
  assert.match(migration, /to service_role/);
});
