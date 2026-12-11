import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const functionPath = fileURLToPath(
  new URL("../supabase/functions/music-upload/index.ts", import.meta.url),
);
const source = readFileSync(functionPath, "utf8");

test("manual music uploads only confirm staging and enter the worker queue", () => {
  const completion = source.slice(
    source.indexOf("async function queueCompletedUpload"),
    source.indexOf("async function recoverPending"),
  );

  assert.match(completion, /admin_confirm_music_upload_session/);
  assert.match(completion, /HeadObjectCommand/);
  assert.match(completion, /worker_complete_music_upload_session/);
  assert.match(completion, /status: "queued"/);
  assert.match(completion, /202/);
  assert.doesNotMatch(source, /async function completeQueuedTask/);
  assert.doesNotMatch(source, /tracks\/manual\//);
  assert.doesNotMatch(source, /completeThroughSupabaseStorage/);
  assert.doesNotMatch(source, /music-fallback/);
});

test("every new R2 upload path checks the configured bucket ceiling", () => {
  assert.match(source, /ListObjectsV2Command/);
  assert.match(source, /R2_MAX_BUCKET_BYTES/);
  assert.match(source, /R2_STORAGE_CAPACITY_LIMIT/);

  const createSession = source.slice(
    source.indexOf("async function createUploadSession"),
    source.indexOf("async function requireServiceAuthorization"),
  );
  const remediation = source.slice(
    source.indexOf("async function remediationPrepare"),
    source.indexOf("async function remediationComplete"),
  );

  assert.match(createSession, /await assertR2Capacity\(sizeBytes\)/);
  assert.match(remediation, /await assertR2Capacity\(sizeBytes\)/);
});

test("the R2 ceiling can be raised or disabled explicitly", () => {
  const capacityConfig = source.slice(
    source.indexOf("function r2MaxBucketBytes"),
    source.indexOf("async function r2BucketSizeBytes"),
  );

  assert.match(capacityConfig, /R2_DEFAULT_CAP_BYTES/);
  assert.match(capacityConfig, /return value/);
  assert.doesNotMatch(capacityConfig, /Math\.min/);
  assert.doesNotMatch(capacityConfig, /value > 0/);
});

test("remediation revision 3 accepts only canonical Ogg Opus objects", () => {
  assert.match(source, /const REMEDIATION_FORMATS[^]*opus: "audio\/ogg"/);
  assert.doesNotMatch(source, /REMEDIATION_FORMATS[^}]*mp3:/);
  assert.match(source, /\[0-9a-f\]\{64\}\\\.opus\$/);
  assert.match(source, /"processing-revision": "3"/);
});
