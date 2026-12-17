import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync(new URL("../supabase/migrations/20261024120000_audio_processing_console.sql", import.meta.url), "utf8");
const revision3 = readFileSync(new URL("../supabase/migrations/20261204120000_standardize_audio_opus_revision3.sql", import.meta.url), "utf8");
// A tela de Músicas é dividida em vários arquivos; o contrato vale para a pasta inteira.
const musicasDir = new URL("../src/features/musicas/", import.meta.url);
const page = readdirSync(musicasDir)
  .filter((name) => /\.tsx?$/.test(name))
  .map((name) => readFileSync(new URL(name, musicasDir), "utf8"))
  .join("\n");
const layout = readFileSync(new URL("../src/components/layout/SystemHealthPopover.tsx", import.meta.url), "utf8");
const worker = readFileSync(new URL("../railway-worker/main.py", import.meta.url), "utf8");
const pipeline = readFileSync(new URL("../railway-worker/audio_pipeline.py", import.meta.url), "utf8");
const reprocessor = readFileSync(new URL("../scripts/process-audio-v2-queue.py", import.meta.url), "utf8");

test("processamento possui área dedicada, filtros, saúde e paginação", () => {
  assert.match(page, />\s*Processamento\s*</);
  assert.match(page, /function AudioProcessingSection/);
  assert.match(page, /Worker/);
  assert.match(page, /Fornecedor/);
  assert.match(page, /Cloudflare R2/);
  assert.match(page, /Gateway\/API/);
  assert.match(page, /<PaginationFooter page=\{page\}/);
  assert.doesNotMatch(page, /<h3 className="font-semibold">Qualidade do áudio<\/h3>/);
});

test("revisão 3 fixa o contrato Opus e valida loudness e true peak medidos", () => {
  for (const token of [
    "processing_revision','0')::int <> 3",
    "codec','') <> 'opus'",
    "container','') <> 'ogg'",
    "target_bitrate','0')::int <> 192000",
    "sample_rate','0')::int <> 48000",
    "channels','0')::int <> 2",
    "not between -18.5 and -17.5",
    "true_peak_dbtp",
  ]) assert.match(revision3, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.ok(revision3.includes("^tracks/audio-v2/[0-9a-f-]{36}/[0-9a-f]{64}\\.opus$"));
  assert.match(pipeline, /AUDIO_TARGET_LUFS = -18\.0/);
  assert.match(pipeline, /AUDIO_TARGET_TRUE_PEAK_DBTP = -2\.0/);
  assert.match(pipeline, /"-vbr",\s*"on"/);
});

test("migração em lotes aguarda a fila de exclusão e limita cada lote a 25", () => {
  assert.match(revision3, /admin_enqueue_audio_revision3_batch/);
  assert.match(revision3, /waiting_cleanup/);
  assert.match(revision3, /waiting_batch/);
  assert.match(revision3, /least\([^;]*25\)/);
  assert.match(revision3, /storage_object_key like 'tracks\/%'/);
  assert.match(reprocessor, /download_current_track_source/);
  assert.match(reprocessor, /"action": "remediation_prepare"/);
  assert.match(reprocessor, /"action": "remediation_cleanup"/);
  assert.match(reprocessor, /cleanup_pending/);
});

test("saúde global e processamento não compartilham cache com formatos diferentes", () => {
  assert.match(layout, /queryKey:\s*\["operational-health"\]/);
  assert.match(page, /queryKey:\s*\["integration-status"\]/);
  assert.match(page, /health\?\.music_import\?\.provider/);
});

test("fila expõe metadados técnicos e reprocessamento é exclusivo do Super Admin", () => {
  for (const field of ["codec", "bitrate", "sample_rate", "channels", "loudness_lufs", "true_peak_dbfs", "loudness_gain_db", "content_hash", "size_bytes", "error_code"]) {
    assert.match(migration, new RegExp(field));
  }
  assert.match(migration, /require_admin_for_backend\(array\['superadmin'\],null\)/);
  assert.match(migration, /status='legacy_reviewed'/);
  assert.match(worker, /DEFAULT_PRINCIPAL_TRACK_LIMIT = 220/);
});
