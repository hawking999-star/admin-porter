/** Limite de segurança das exportações: evita travar o navegador. */
export const EXPORT_ROW_LIMIT = 5_000;
const EXPORT_PAGE_SIZE = 500;

/** Percorre todas as páginas de uma listagem, para exportar tudo o que foi filtrado. */
export async function fetchAllPages<Row>(
  fetchPage: (page: number, pageSize: number) => Promise<{ rows: Row[]; total: number }>,
): Promise<{ rows: Row[]; truncated: boolean }> {
  const rows: Row[] = [];
  let total = 0;
  for (let page = 1; rows.length < EXPORT_ROW_LIMIT; page += 1) {
    const result = await fetchPage(page, EXPORT_PAGE_SIZE);
    total = result.total;
    rows.push(...result.rows);
    if (result.rows.length < EXPORT_PAGE_SIZE || rows.length >= total) break;
  }
  return { rows: rows.slice(0, EXPORT_ROW_LIMIT), truncated: total > EXPORT_ROW_LIMIT };
}
