import assert from "node:assert/strict";
import test from "node:test";
import { PRESENCE_TIMEOUT_MS, resolvePresence } from "../src/lib/presence.ts";

const NOW = Date.parse("2026-12-17T15:00:00Z");
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const session = (patch = {}) => ({ status: "active", started_at: at(-120), expires_at: at(600), last_heartbeat_at: at(-1), ...patch });

test("mantém o status gravado enquanto o app dá sinal", () => {
  for (const status of ["active", "in_call", "idle", "blocked", "outside_shift"]) {
    assert.equal(resolvePresence(status, session(), NOW).status, status);
  }
});

test("app desligado sem avisar deixa de aparecer online depois de 5 minutos", () => {
  const last = (ms: number) => session({ last_heartbeat_at: new Date(NOW - ms).toISOString() });
  assert.equal(resolvePresence("active", last(PRESENCE_TIMEOUT_MS - 1_000), NOW).status, "active");
  assert.deepEqual(
    { ...resolvePresence("active", last(PRESENCE_TIMEOUT_MS), NOW), lastSignalAt: null },
    { status: "offline", offlineReason: "no_signal", lastSignalAt: null },
  );
});

test("sessão vencida, encerrada ou inexistente nunca conta como online", () => {
  assert.equal(resolvePresence("active", session({ expires_at: at(-1) }), NOW).offlineReason, "expired");
  assert.equal(resolvePresence("active", session({ status: "expired" }), NOW).offlineReason, "expired");
  assert.equal(resolvePresence("in_call", session({ status: "ended" }), NOW).offlineReason, "logged_out");
  assert.equal(resolvePresence("active", null, NOW).status, "offline");
  assert.equal(resolvePresence("offline", session({ status: "expired" }), NOW).offlineReason, "expired");
  assert.equal(resolvePresence("offline", session({ status: "ended" }), NOW).offlineReason, "logged_out");
  assert.equal(resolvePresence("active", session({ expires_at: null }), NOW).status, "offline");
});

test("login recém-feito aparece online antes do primeiro sinal", () => {
  assert.equal(resolvePresence("active", session({ started_at: at(-1), last_heartbeat_at: null }), NOW).status, "active");
});
