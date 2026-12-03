import { formatDateTimePE } from "@/lib/format";

export interface StatementExportRow {
  vecino: string;
  lote: string;
  tipo: string;
  concepto: string;
  fechaReunion: string;
  montoTotal: number;
  montoPagado: number;
  saldoPendiente: number;
  estado: string;
  recibos: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeFileSlug(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
}

/**
 * Exporta el Estado de Cuenta (individual o consolidado) a un archivo Excel (.xls)
 * con encabezados formateados, codificación UTF-8 y fila de totales.
 */
export function exportStatementToExcel(params: {
  title: string;
  subtitle?: string;
  rows: StatementExportRow[];
  fileNamePrefix?: string;
}) {
  const { title, subtitle, rows, fileNamePrefix = "Estado_de_Cuenta" } = params;

  const totalEmitido = rows.reduce((acc, r) => acc + r.montoTotal, 0);
  const totalPagado = rows.reduce((acc, r) => acc + r.montoPagado, 0);
  const totalSaldo = rows.reduce((acc, r) => acc + r.saldoPendiente, 0);
  const issuedAt = formatDateTimePE(new Date().toISOString());

  const tableRowsHtml = rows
    .map(
      (r) => `
      <tr>
        <td>${escapeHtml(r.vecino)}</td>
        <td>${escapeHtml(r.lote || "-")}</td>
        <td>${escapeHtml(r.tipo)}</td>
        <td>${escapeHtml(r.concepto)}</td>
        <td>${escapeHtml(r.fechaReunion || "-")}</td>
        <td style="mso-number-format:'#,##0.00';text-align:right;">${r.montoTotal.toFixed(2)}</td>
        <td style="mso-number-format:'#,##0.00';text-align:right;color:#047857;">${r.montoPagado.toFixed(2)}</td>
        <td style="mso-number-format:'#,##0.00';text-align:right;color:#b91c1c;font-weight:bold;">${r.saldoPendiente.toFixed(2)}</td>
        <td>${escapeHtml(r.estado)}</td>
        <td>${escapeHtml(r.recibos || "-")}</td>
      </tr>`
    )
    .join("");

  const html = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="UTF-8" />
  <style>
    table { border-collapse: collapse; font-family: Arial, sans-serif; font-size: 11pt; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; vertical-align: top; }
    th { background-color: #1e3a8a; color: #ffffff; font-weight: bold; text-align: left; }
    .meta { border: none; font-size: 10pt; color: #334155; }
    .total-row td { background-color: #f1f5f9; font-weight: bold; }
  </style>
</head>
<body>
  <table>
    <tr><td colspan="10" class="meta" style="font-size:14pt;font-weight:bold;color:#0f172a;">ASOCIACIÓN BELLO HORIZONTE</td></tr>
    <tr><td colspan="10" class="meta" style="font-size:12pt;font-weight:bold;">${escapeHtml(title)}</td></tr>
    ${
      subtitle
        ? `<tr><td colspan="10" class="meta">${escapeHtml(subtitle)}</td></tr>`
        : ""
    }
    <tr><td colspan="10" class="meta">Emitido: ${escapeHtml(issuedAt)} (Perú)</td></tr>
    <tr><td colspan="10" class="meta"></td></tr>
    <thead>
      <tr>
        <th>Vecino</th>
        <th>Mz / Lote</th>
        <th>Tipo</th>
        <th>Concepto / Descripción</th>
        <th>Fecha Reunión</th>
        <th>Monto Total (S/)</th>
        <th>Pagado (S/)</th>
        <th>Saldo Pendiente (S/)</th>
        <th>Estado</th>
        <th>Recibos / Pagos</th>
      </tr>
    </thead>
    <tbody>
      ${tableRowsHtml}
      <tr class="total-row">
        <td colspan="5">TOTALES (${rows.length} registros)</td>
        <td style="mso-number-format:'#,##0.00';text-align:right;">${totalEmitido.toFixed(2)}</td>
        <td style="mso-number-format:'#,##0.00';text-align:right;color:#047857;">${totalPagado.toFixed(2)}</td>
        <td style="mso-number-format:'#,##0.00';text-align:right;color:#b91c1c;">${totalSaldo.toFixed(2)}</td>
        <td colspan="2"></td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;

  const blob = new Blob(["\uFEFF" + html], {
    type: "application/vnd.ms-excel;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const dateTag = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `${safeFileSlug(fileNamePrefix)}_${dateTag}.xls`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Abre una vista oficial lista para Imprimir o Guardar como PDF del Estado de Cuenta.
 */
export function printStatementPdf(params: {
  title: string;
  subtitle?: string;
  neighborName?: string;
  neighborLote?: string | null;
  rows: StatementExportRow[];
}) {
  const { title, subtitle, neighborName, neighborLote, rows } = params;

  const totalEmitido = rows.reduce((acc, r) => acc + r.montoTotal, 0);
  const totalPagado = rows.reduce((acc, r) => acc + r.montoPagado, 0);
  const totalSaldo = rows.reduce((acc, r) => acc + r.saldoPendiente, 0);
  const issuedAt = formatDateTimePE(new Date().toISOString());

  const rowsHtml = rows
    .map(
      (r) => `
      <tr>
        ${neighborName ? "" : `<td><strong>${escapeHtml(r.vecino)}</strong>${r.lote ? `<div style="font-size:10px;color:#64748b;">${escapeHtml(r.lote)}</div>` : ""}</td>`}
        <td><span class="badge">${escapeHtml(r.tipo)}</span></td>
        <td>
          <div>${escapeHtml(r.concepto)}</div>
          ${r.fechaReunion ? `<div style="font-size:10px;color:#475569;margin-top:2px;">Reunión: ${escapeHtml(r.fechaReunion)}</div>` : ""}
          ${r.recibos ? `<div style="font-size:10px;color:#047857;margin-top:2px;">${escapeHtml(r.recibos)}</div>` : ""}
        </td>
        <td class="num">S/ ${r.montoTotal.toFixed(2)}</td>
        <td class="num paid">S/ ${r.montoPagado.toFixed(2)}</td>
        <td class="num ${r.saldoPendiente > 0 ? "debt" : "paid"}">S/ ${r.saldoPendiente.toFixed(2)}</td>
        <td>${escapeHtml(r.estado)}</td>
      </tr>`
    )
    .join("");

  const html = `<!DOCTYPE html>
<html lang="es-PE">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)} — Asociación Bello Horizonte</title>
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 0; padding: 16px; font-size: 12px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1e3a8a; padding-bottom: 12px; margin-bottom: 16px; }
    .org { font-size: 17px; font-weight: 800; color: #1e3a8a; margin: 0; }
    .doc-title { font-size: 14px; font-weight: 700; margin: 4px 0 0; }
    .meta { font-size: 11px; color: #475569; margin-top: 3px; }
    .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 16px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; background: #f8fafc; }
    .kpi-label { font-size: 10px; text-transform: uppercase; color: #475569; font-weight: 700; }
    .kpi-val { font-size: 18px; font-weight: 800; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #1e3a8a; color: #fff; font-weight: 700; }
    .num { text-align: right; white-space: nowrap; }
    .paid { color: #047857; font-weight: 700; }
    .debt { color: #b91c1c; font-weight: 700; }
    .badge { display: inline-block; background: #e2e8f0; color: #1e293b; border-radius: 999px; padding: 2px 7px; font-size: 10px; font-weight: 700; }
    .totals td { background: #f1f5f9; font-weight: 800; }
    .signatures { display: grid; grid-template-columns: repeat(2, 1fr); gap: 40px; margin-top: 44px; text-align: center; font-size: 11px; }
    .sig-line { border-top: 1px solid #334155; padding-top: 6px; margin-top: 32px; color: #334155; }
    .no-print { margin-bottom: 14px; text-align: right; }
    .btn { background: #1e3a8a; color: #fff; border: none; border-radius: 6px; padding: 8px 14px; font-size: 12px; font-weight: 700; cursor: pointer; }
    @media print { .no-print { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="no-print">
    <button class="btn" onclick="window.print()">Imprimir / Guardar como PDF</button>
  </div>
  <div class="header">
    <div>
      <p class="org">ASOCIACIÓN BELLO HORIZONTE</p>
      <p class="doc-title">${escapeHtml(title)}</p>
      ${neighborName ? `<p class="meta"><strong>Vecino:</strong> ${escapeHtml(neighborName)}${neighborLote ? ` · ${escapeHtml(neighborLote)}` : ""}</p>` : ""}
      ${subtitle ? `<p class="meta">${escapeHtml(subtitle)}</p>` : ""}
    </div>
    <div style="text-align:right;">
      <p class="meta"><strong>Fecha de emisión:</strong></p>
      <p class="meta">${escapeHtml(issuedAt)}</p>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi">
      <div class="kpi-label">Total Emitido</div>
      <div class="kpi-val">S/ ${totalEmitido.toFixed(2)}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Total Pagado</div>
      <div class="kpi-val paid">S/ ${totalPagado.toFixed(2)}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Saldo Pendiente</div>
      <div class="kpi-val ${totalSaldo > 0 ? "debt" : "paid"}">S/ ${totalSaldo.toFixed(2)}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        ${neighborName ? "" : "<th>Vecino</th>"}
        <th>Tipo</th>
        <th>Concepto / Detalle</th>
        <th class="num">Total</th>
        <th class="num">Pagado</th>
        <th class="num">Saldo</th>
        <th>Estado</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
      <tr class="totals">
        <td colspan="${neighborName ? 2 : 3}">TOTALES (${rows.length} movimientos)</td>
        <td class="num">S/ ${totalEmitido.toFixed(2)}</td>
        <td class="num paid">S/ ${totalPagado.toFixed(2)}</td>
        <td class="num ${totalSaldo > 0 ? "debt" : "paid"}">S/ ${totalSaldo.toFixed(2)}</td>
        <td></td>
      </tr>
    </tbody>
  </table>

  <div class="signatures">
    <div class="sig-line">Tesorería — Asociación Bello Horizonte</div>
    <div class="sig-line">Presidencia — Asociación Bello Horizonte</div>
  </div>
</body>
</html>`;

  const win = window.open("", "_blank", "width=960,height=760");
  if (!win) {
    window.alert(
      "Tu navegador bloqueó la ventana emergente. Permite ventanas emergentes para imprimir o guardar el PDF."
    );
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => {
    win.print();
  }, 300);
}
