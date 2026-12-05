import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migrationPath = new URL(
  "../supabase/migrations/20261024123000_configurable_playlist_policy.sql",
  import.meta.url,
);
const workerPath = new URL("../railway-worker/main.py", import.meta.url);
const migration = readFileSync(migrationPath, "utf8");
const worker = readFileSync(workerPath, "utf8");

test("a política usa padrão 220 e exceção por unidade, sem privilégio por perfil", () => {
  assert.match(migration, /principal_track_limit[^\n]+220/);
  assert.match(migration, /scope_type='unit'/);
  assert.match(migration, /scope_type='global'/);
  assert.doesNotMatch(migration, /admin_account\.role = 'superadmin'/);
  assert.match(migration, /least\(greatest\(\(v_value->>'principal_track_limit'\)::int,1\),400\)/);
  assert.match(migration, /least\(greatest\(\(v_value->>'secondary_playlist_limit'\)::int,0\),10\)/);
});

test("App e worker consultam a mesma regra do banco", () => {
  assert.match(migration, /'principal_track_limit',v_principal/);
  assert.match(migration, /principal_track_limit_for_operator/);
  assert.match(worker, /MAX_TRACKS = max\(int\(env\("MAX_TRACKS", "400"\)\), 400\)/);
  assert.match(worker, /DEFAULT_PRINCIPAL_TRACK_LIMIT = 220/);
  assert.match(worker, /supabase\.rpc\(\s*"worker_get_principal_track_limit"/);
  assert.doesNotMatch(worker, /PRINCIPAL_TRACK_LIMIT = int\(env/);
});

test("administração e cópias respeitam autorização e tetos técnicos", () => {
  assert.match(migration, /require_admin_for_backend\(array\['superadmin'\]/);
  assert.match(migration, /p_principal_track_limit>400/);
  assert.match(migration, /p_secondary_playlist_limit>10/);
  assert.match(migration, /v_track_count > 400/);
  assert.match(migration, /track_count between 1 and 400/);
  assert.match(migration, /secondary_playlist_limit_for_operator/);
});
