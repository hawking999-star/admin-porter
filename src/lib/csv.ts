export type CsvColumn<Row> = {
  header: string;
  value: (row: Row) => unknown;
};

function csvCell(value: unknown): string {
  const text = value == null
    ? ""
    : typeof value === "string"
      ? value
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

/** Ponto e vírgula: com vírgula, o Excel em português abre tudo em uma coluna só. */
export function csvLine(values: unknown[]): string {
  return values.map(csvCell).join(";");
}

export function downloadCsv<Row>(filename: string, rows: Row[], columns: CsvColumn<Row>[]): void {
  downloadCsvLines(filename, [
    csvLine(columns.map((column) => column.header)),
    ...rows.map((row) => csvLine(columns.map((column) => column.value(row)))),
  ]);
}

/** O prefixo BOM (U+FEFF) faz o Excel abrir os acentos corretamente. */
export function downloadCsvLines(filename: string, lines: string[]): void {
  const blob = new Blob([String.fromCharCode(0xfeff) + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
