import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { downloadCsv, type CsvColumn } from "@/lib/csv";
import { errorMessage } from "@/lib/errors";
import { EXPORT_ROW_LIMIT, fetchAllPages } from "@/lib/fetch-all";

export function ExportCsvButton<Row>({
  filename,
  rows,
  columns,
  fetchPage,
  label = "Exportar CSV",
}: {
  filename: string;
  /** Linhas visíveis. Sem `fetchPage`, são elas que vão para o arquivo. */
  rows: Row[];
  columns: CsvColumn<Row>[];
  /** Busca uma página com os filtros atuais; exporta todas, não só a visível. */
  fetchPage?: (page: number, pageSize: number) => Promise<{ rows: Row[]; total: number }>;
  label?: string;
}) {
  const [exporting, setExporting] = useState(false);

  const exportRows = async () => {
    setExporting(true);
    try {
      const result = fetchPage ? await fetchAllPages(fetchPage) : { rows, truncated: false };
      downloadCsv(filename, result.rows, columns);
      if (result.truncated) {
        toast.warning(`Exportamos os primeiros ${EXPORT_ROW_LIMIT.toLocaleString("pt-BR")} registros. Use os filtros para dividir o restante.`);
      } else {
        toast.success(result.rows.length === 1 ? "1 registro exportado." : `${result.rows.length.toLocaleString("pt-BR")} registros exportados.`);
      }
    } catch (error) {
      toast.error("Não foi possível exportar", { description: errorMessage(error) });
    } finally {
      setExporting(false);
    }
  };

  return (
    <Button variant="outline" size="sm" onClick={() => void exportRows()} disabled={!rows.length || exporting}>
      {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
      {exporting ? "Exportando…" : label}
    </Button>
  );
}
