import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync(
  new URL("../supabase/migrations/20261211190000_fix_music_storage_audit_scope.sql", import.meta.url),
  "utf8",
);
const jobStatusMigration = readFileSync(
  new URL(
    "../supabase/migrations/20261211193000_reconcile_legacy_download_job_status.sql",
    import.meta.url,
  ),
  "utf8",
);
const itemStatusMigration = readFileSync(
  new URL(
    "../supabase/migrations/20261211200000_reconcile_terminal_import_items.sql",
    import.meta.url,
  ),
  "utf8",
);

test("storage overview only counts available objects managed by the current R2 library", () => {
  assert.match(migration, /track\.status = 'available'/);
  assert.match(migration, /track\.storage_object_key like 'tracks\/%'/);
  assert.match(migration, /'failed_measurements'/);
  assert.match(migration, /storage_audit_error/);
});

test("orphan cleanup cannot enqueue legacy external-storage objects", () => {
  const queueFunction = migration.split(
    "create or replace function public.admin_queue_orphaned_music_deletions",
  )[1] ?? "";
  assert.match(queueFunction, /track\.storage_object_key like 'tracks\/%'/);
});

test("historical terminal imports cannot remain in the active operational queue", () => {
  assert.match(jobStatusMigration, /when 'done' then 'completed'/);
  assert.match(jobStatusMigration, /when 'partial' then 'completed_with_issues'/);
  assert.match(jobStatusMigration, /when 'error' then 'failed'/);
  assert.match(jobStatusMigration, /operational_status = 'queued'/);
  assert.match(jobStatusMigration, /status in \('done', 'partial', 'error'\)/);
});

test("terminal import items are reconciled without dismissing review work", () => {
  assert.match(itemStatusMigration, /item\.track_id is not null/);
  assert.match(itemStatusMigration, /item_status = 'completed'/);
  assert.match(itemStatusMigration, /item\.track_id is null/);
  assert.match(itemStatusMigration, /item_status = 'skipped'/);
  assert.match(
    itemStatusMigration,
    /'completed', 'completed_with_issues', 'failed', 'cancelled'/,
  );
  assert.doesNotMatch(itemStatusMigration, /review_recommended/);
  assert.doesNotMatch(itemStatusMigration, /waiting_review/);
});
