import { beforeEach, expect, it, vi } from "vitest";
import { countLogLevels, fetchLogs, type LogCursor, type LogEntry } from "@/features/logs/queries";
import { fetchAllPages } from "@/lib/fetch-all";

const mock = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: mock.fetch },
  }) };
});

const START = Date.parse("2026-12-01T00:00:00Z");
const minute = (index: number) => new Date(START + index * 60_000).toISOString();
const operators = { display_name: "Ana", registered_name: "ANA LIMA" };
// Fontes com tamanhos bem diferentes: era aí que a paginação antiga perdia registros.
const tables: Record<string, any[]> = {
  operator_status_history: Array.from({ length: 70 }, (_, i) => ({ id: `s${i}`, to_status: i % 10 ? "active" : "blocked", reason_code: "call_finished", source: "microsip", occurred_at: minute(i * 3), operators })),
  operational_events: Array.from({ length: 23 }, (_, i) => ({ id: `e${i}`, event_type: "call.started", occurred_at: minute(i * 7 + 1), operators })),
  download_jobs: Array.from({ length: 4 }, (_, i) => ({ id: `j${i}`, status: i ? "done" : "error", total: 3, completed: 3, failed: 0, created_at: minute(i * 50 + 2), playlists: { name: "Teste", operators } })),
  operator_sessions: [],
};
let urls: URL[];

beforeEach(() => {
  urls = [];
  mock.fetch.mockReset().mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input)); urls.push(url);
    const column = url.searchParams.get("order")?.split(".")[0];
    const rows = [...tables[url.pathname.split("/").pop()!]];
    if (column) rows.sort((a, b) => String(b[column]).localeCompare(String(a[column])));
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const headers = { "Content-Type": "application/json", "Content-Range": `*/${rows.length}` };
    if (offset > 0 && offset >= rows.length) {
      return new Response(JSON.stringify({ code: "PGRST103", message: "Requested range not satisfiable" }), { status: 416, headers });
    }
    const body = init?.method === "HEAD" ? null : JSON.stringify(rows.slice(offset, offset + Number(url.searchParams.get("limit") ?? 1000)));
    return new Response(body, { status: 200, headers });
  });
});

it("percorre todas as páginas em ordem, sem pular nem repetir", async () => {
  const seen: LogEntry[] = [];
  let cursor: LogCursor = {};
  let total = Infinity;
  let pages = 0;
  while (seen.length < total) {
    const page = await fetchLogs({ pageSize: 10, cursor });
    seen.push(...page.rows); cursor = page.next; total = page.total; pages += 1;
    expect(pages).toBeLessThan(20);
  }
  expect(total).toBe(97);
  expect(new Set(seen.map((row) => row.id)).size).toBe(97);
  const times = seen.map((row) => row.occurred_at);
  expect(times).toEqual([...times].sort().reverse());
  expect(pages).toBe(10);
});

it("filtra nível, pessoa e texto em português no banco", async () => {
  await fetchLogs({ pageSize: 10, category: "status", level: "warning", actor: "Ana", search: "Telefone" });
  expect(urls).toHaveLength(1);
  const params = urls[0].searchParams;
  expect(params.get("to_status")).toBe("eq.blocked");
  expect(params.get("operators.or")).toContain("registered_name.ilike.%Ana%");
  expect(params.get("or")).toBe('(source.in.("microsip"))');

  urls = [];
  const errors = await fetchLogs({ pageSize: 10, level: "error" });
  // Só importações geram erro; as outras fontes nem são consultadas.
  expect(urls.map((url) => url.pathname)).toEqual(["/rest/v1/download_jobs"]);
  expect(errors.rows.every((row) => row.category === "importacao")).toBe(true);
});

it("conta os níveis pelo total, não pela página", async () => {
  const levels = await countLogLevels({ pageSize: 10, category: "status" });
  expect(levels).toEqual({ info: 70, warning: 70, error: 0 });
  expect(urls.map((url) => url.searchParams.get("to_status")).sort()).toEqual(["eq.blocked", "neq.blocked"]);
});

it("a exportação busca todas as páginas e avisa quando corta", async () => {
  const all = Array.from({ length: 1_234 }, (_, index) => index);
  const source = (rows: number[]) => async (page: number, size: number) => ({ rows: rows.slice((page - 1) * size, page * size), total: rows.length });
  expect(await fetchAllPages(source(all))).toEqual({ rows: all, truncated: false });
  const large = await fetchAllPages(source(Array.from({ length: 5_200 }, (_, index) => index)));
  expect(large.rows).toHaveLength(5_000);
  expect(large.truncated).toBe(true);
});
