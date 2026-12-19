import type { Row } from 'write-excel-file/browser';
import type { Donation, Expense, MandalSettings } from '../types/mandal';
import { formatDate, numberToIndianWords } from './utils';

export type ExportFormat = 'excel' | 'csv' | 'pdf';

export interface ExportFilterMeta {
  year: string;
  startDate?: string;
  endDate?: string;
  paymentMethod?: string;
}

function buildFilterScopeText(filters: ExportFilterMeta): string {
  const parts: string[] = [];
  parts.push(filters.year && filters.year !== 'All' ? `Festival Year: ${filters.year}` : 'Festival Year: All Years');
  if (filters.startDate || filters.endDate) {
    parts.push(`Date Range: ${filters.startDate ? formatDate(filters.startDate) : 'Start'} to ${filters.endDate ? formatDate(filters.endDate) : 'Present'}`);
  }
  if (filters.paymentMethod && filters.paymentMethod !== 'All') {
    parts.push(`Payment Method: ${filters.paymentMethod}`);
  }
  return parts.join('  |  ');
}

function buildFileTag(filters: ExportFilterMeta): string {
  const parts: string[] = [];
  parts.push(filters.year && filters.year !== 'All' ? filters.year : 'AllYears');
  if (filters.startDate && filters.endDate) {
    parts.push(`${filters.startDate}_to_${filters.endDate}`);
  } else if (filters.startDate) {
    parts.push(`from_${filters.startDate}`);
  } else if (filters.endDate) {
    parts.push(`until_${filters.endDate}`);
  }
  if (filters.paymentMethod && filters.paymentMethod !== 'All') {
    parts.push(filters.paymentMethod.replace(/\s+/g, ''));
  }
  return parts.join('_');
}

function formatRupeesPlain(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `Rs. ${safe.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export function exportToCSV(
  filename: string,
  headers: string[],
  rows: (string | number)[][],
  footerRow?: (string | number)[],
): void {
  const escape = (val: string | number) => {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const allRows = footerRow ? [...rows, footerRow] : rows;
  const csvBody = [
    headers.map(escape).join(','),
    ...allRows.map((r) => r.map(escape).join(',')),
  ].join('\r\n');
  // Include UTF-8 BOM so Marathi/Hindi/Unicode characters open cleanly in Microsoft Excel
  const blob = new Blob([`\uFEFF${csvBody}`], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `${filename}.csv`);
}

export async function exportToExcel(
  filename: string,
  sheetName: string,
  headers: string[],
  rows: (string | number)[][],
  options?: {
    title?: string;
    subtitle?: string;
    footerRow?: (string | number)[];
    columnWidths?: number[];
  },
): Promise<void> {
  const sheetRows: Row[] = [];

  if (options?.title) {
    sheetRows.push([
      {
        value: options.title,
        fontWeight: 'bold',
        fontSize: 13,
        textColor: '#9A3412',
      },
    ]);
  }
  if (options?.subtitle) {
    sheetRows.push([
      {
        value: options.subtitle,
        fontSize: 10,
        textColor: '#57534E',
      },
    ]);
  }
  if (options?.title || options?.subtitle) {
    sheetRows.push([{ value: '' }]);
  }

  const headerRow: Row = headers.map((h) => ({
    value: h,
    fontWeight: 'bold',
    backgroundColor: '#EA580C',
    textColor: '#FFFFFF',
    align: 'left',
  }));
  sheetRows.push(headerRow);

  for (const r of rows) {
    sheetRows.push(
      r.map((cell) =>
        typeof cell === 'number'
          ? { value: cell, type: Number, align: 'right' }
          : { value: String(cell ?? ''), type: String, align: 'left' },
      ),
    );
  }

  if (options?.footerRow) {
    sheetRows.push(
      options.footerRow.map((cell) =>
        typeof cell === 'number'
          ? {
              value: cell,
              type: Number,
              fontWeight: 'bold',
              backgroundColor: '#FFF7ED',
              textColor: '#9A3412',
              align: 'right',
            }
          : {
              value: String(cell ?? ''),
              type: String,
              fontWeight: 'bold',
              backgroundColor: '#FFF7ED',
              textColor: '#9A3412',
              align: 'left',
            },
      ),
    );
  }

  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const columns = options?.columnWidths?.map((w) => ({ width: w }));
  await writeXlsxFile(sheetRows, {
    sheet: sheetName.slice(0, 31),
    ...(columns ? { columns } : {}),
  }).toFile(`${filename}.xlsx`);
}

export async function exportToPDF(
  filename: string,
  title: string,
  subtitle: string,
  headers: string[],
  rows: (string | number)[][],
  summaryLines: string[] = [],
  options?: {
    footerRow?: (string | number)[];
    rightAlignColumns?: number[];
  },
): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = new jsPDF({ orientation: headers.length >= 6 ? 'landscape' : 'portrait' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Top saffron & gold header accents
  doc.setFillColor(234, 88, 12);
  doc.rect(0, 0, pageWidth, 4.5, 'F');
  doc.setFillColor(245, 158, 11);
  doc.rect(0, 4.5, pageWidth, 1.2, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(90, 24, 24);
  doc.text(title, 14, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(87, 83, 78);
  doc.text(subtitle, 14, 22.5);

  let startY = 28;
  if (summaryLines.length > 0) {
    doc.setFillColor(255, 247, 237);
    doc.setDrawColor(253, 186, 116);
    const boxHeight = summaryLines.length * 5.2 + 5;
    doc.roundedRect(14, startY - 3.5, pageWidth - 28, boxHeight, 1.8, 1.8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(124, 45, 18);
    summaryLines.forEach((line, i) => {
      doc.text(line, 18, startY + 1.5 + i * 5.2);
    });
    startY += boxHeight + 4;
  }

  const columnStyles: Record<number, { halign: 'left' | 'right' | 'center' }> = {};
  (options?.rightAlignColumns || []).forEach((colIdx) => {
    columnStyles[colIdx] = { halign: 'right' };
  });

  const isWideTable = headers.length >= 12;
  autoTable(doc, {
    head: [headers],
    body: rows.map((row) => row.map((cell) => String(cell ?? ''))),
    ...(options?.footerRow
      ? { foot: [options.footerRow.map((cell) => String(cell ?? ''))] }
      : {}),
    startY,
    columnStyles,
    styles: {
      fontSize: isWideTable ? 6.8 : 8.5,
      cellPadding: isWideTable ? 1.8 : 3,
      textColor: [28, 25, 23],
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [234, 88, 12],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    footStyles: {
      fillColor: [255, 237, 213],
      textColor: [124, 45, 18],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [250, 248, 245],
    },
    didDrawPage: (data) => {
      const pageCount = doc.getNumberOfPages();
      const pageHeight = doc.internal.pageSize.getHeight();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(120, 113, 108);
      doc.text(
        `Page ${data.pageNumber} of ${pageCount}`,
        pageWidth - 14,
        pageHeight - 8,
        { align: 'right' },
      );
    },
  });

  doc.save(`${filename}.pdf`);
}

/**
 * Dedicated Donations Report Export (Excel, CSV, PDF) using ONLY actual database records.
 */
export async function exportDonationsReport(
  donations: Donation[],
  settings: MandalSettings,
  format: ExportFormat,
  filters: ExportFilterMeta,
): Promise<{ count: number; total: number; filename: string }> {
  const sorted = [...donations].sort((a, b) => a.date.localeCompare(b.date));
  const totalAmount = sorted.reduce((sum, d) => sum + d.amount, 0);
  const completedAmount = sorted
    .filter((d) => d.status === 'Completed')
    .reduce((sum, d) => sum + d.amount, 0);
  const pendingList = sorted.filter((d) => d.status === 'Pending');
  const pendingAmount = pendingList.reduce((sum, d) => sum + d.amount, 0);

  const scopeText = buildFilterScopeText(filters);
  const filename = `Donations_Report_${buildFileTag(filters)}`;
  const generatedLabel = `Generated on ${new Date().toLocaleDateString('en-IN')}  |  Reg. ${settings.registrationNumber}`;

  const headers = [
    'Donor Name',
    'Donation Amount (INR)',
    'Donation Date',
    'Payment Method',
    'Receipt Number',
    'Collector Name',
    'Festival Year',
  ];

  const rows: (string | number)[][] = sorted.map((d) => [
    d.donorName || '—',
    d.amount,
    formatDate(d.date),
    d.paymentMethod || '—',
    d.receiptNo || '—',
    d.recordedBy || '—',
    d.festivalYear || Number(d.date.slice(0, 4)) || '',
  ]);

  const footerRowNumeric: (string | number)[] = [
    `TOTAL (${sorted.length} ${sorted.length === 1 ? 'Donation' : 'Donations'})`,
    totalAmount,
    '',
    '',
    '',
    '',
    '',
  ];

  if (format === 'csv') {
    exportToCSV(filename, headers, rows, footerRowNumeric);
  } else if (format === 'excel') {
    await exportToExcel(filename, 'Donations Report', headers, rows, {
      title: `${settings.mandalName} — Donations Report`,
      subtitle: `${scopeText}  |  ${generatedLabel}`,
      footerRow: footerRowNumeric,
      columnWidths: [28, 22, 16, 18, 18, 22, 15],
    });
  } else {
    const pdfRows = sorted.map((d) => [
      d.donorName || '—',
      formatRupeesPlain(d.amount),
      formatDate(d.date),
      d.paymentMethod || '—',
      d.receiptNo || '—',
      d.recordedBy || '—',
      String(d.festivalYear || Number(d.date.slice(0, 4)) || ''),
    ]);
    const pdfFooterRow = [
      `TOTAL (${sorted.length} ${sorted.length === 1 ? 'Record' : 'Records'})`,
      formatRupeesPlain(totalAmount),
      '',
      '',
      '',
      '',
      '',
    ];
    const summaryLines = [
      scopeText,
      `Total Donations: ${formatRupeesPlain(totalAmount)} (${sorted.length} entries)  |  Completed: ${formatRupeesPlain(completedAmount)}${
        pendingList.length > 0 ? `  |  Pending: ${formatRupeesPlain(pendingAmount)} (${pendingList.length})` : ''
      }`,
    ];
    await exportToPDF(
      filename,
      `${settings.mandalName} — Donations Report`,
      generatedLabel,
      headers,
      pdfRows,
      summaryLines,
      {
        footerRow: pdfFooterRow,
        rightAlignColumns: [1, 6],
      },
    );
  }

  return { count: sorted.length, total: totalAmount, filename };
}

/**
 * Dedicated Expenses Report Export (Excel, CSV, PDF) using ONLY actual database records.
 */
export async function exportExpensesReport(
  expenses: Expense[],
  settings: MandalSettings,
  format: ExportFormat,
  filters: ExportFilterMeta,
): Promise<{ count: number; total: number; filename: string }> {
  const sorted = [...expenses].sort((a, b) => a.date.localeCompare(b.date));
  const totalAmount = sorted.reduce((sum, e) => sum + e.amount, 0);
  const approvedAmount = sorted
    .filter((e) => e.status === 'Approved')
    .reduce((sum, e) => sum + e.amount, 0);
  const pendingList = sorted.filter((e) => e.status === 'Pending');
  const pendingAmount = pendingList.reduce((sum, e) => sum + e.amount, 0);

  const scopeText = buildFilterScopeText(filters);
  const filename = `Expenses_Report_${buildFileTag(filters)}`;
  const generatedLabel = `Generated on ${new Date().toLocaleDateString('en-IN')}  |  Reg. ${settings.registrationNumber}`;

  const headers = [
    'Expense Title',
    'Category',
    'Amount (INR)',
    'Expense Date',
    'Paid By',
    'Vendor Name',
    'Payment Method',
    'Bill / Attachment Reference',
    'Festival Year',
  ];

  const resolveBillRef = (e: Expense): string => {
    if (e.billName && e.billName.trim()) return e.billName.trim();
    if (e.billUrl && e.billUrl.trim()) {
      return e.billUrl.startsWith('data:') ? 'Attached Bill Copy' : e.billUrl.trim();
    }
    return '—';
  };

  const rows: (string | number)[][] = sorted.map((e) => [
    e.title || '—',
    e.category || '—',
    e.amount,
    formatDate(e.date),
    e.submittedBy || '—',
    e.vendorName || '—',
    e.paymentMethod || '—',
    resolveBillRef(e),
    e.festivalYear || Number(e.date.slice(0, 4)) || '',
  ]);

  const footerRowNumeric: (string | number)[] = [
    `TOTAL (${sorted.length} ${sorted.length === 1 ? 'Expense' : 'Expenses'})`,
    '',
    totalAmount,
    '',
    '',
    '',
    '',
    '',
    '',
  ];

  if (format === 'csv') {
    exportToCSV(filename, headers, rows, footerRowNumeric);
  } else if (format === 'excel') {
    await exportToExcel(filename, 'Expenses Report', headers, rows, {
      title: `${settings.mandalName} — Expenses Report`,
      subtitle: `${scopeText}  |  ${generatedLabel}`,
      footerRow: footerRowNumeric,
      columnWidths: [26, 20, 18, 15, 20, 22, 16, 24, 14],
    });
  } else {
    const pdfRows = sorted.map((e) => [
      e.title || '—',
      e.category || '—',
      formatRupeesPlain(e.amount),
      formatDate(e.date),
      e.submittedBy || '—',
      e.vendorName || '—',
      e.paymentMethod || '—',
      resolveBillRef(e),
      String(e.festivalYear || Number(e.date.slice(0, 4)) || ''),
    ]);
    const pdfFooterRow = [
      `TOTAL (${sorted.length} ${sorted.length === 1 ? 'Record' : 'Records'})`,
      '',
      formatRupeesPlain(totalAmount),
      '',
      '',
      '',
      '',
      '',
      '',
    ];
    const summaryLines = [
      scopeText,
      `Total Expenses: ${formatRupeesPlain(totalAmount)} (${sorted.length} entries)  |  Approved: ${formatRupeesPlain(approvedAmount)}${
        pendingList.length > 0 ? `  |  Pending: ${formatRupeesPlain(pendingAmount)} (${pendingList.length})` : ''
      }`,
    ];
    await exportToPDF(
      filename,
      `${settings.mandalName} — Expenses Report`,
      generatedLabel,
      headers,
      pdfRows,
      summaryLines,
      {
        footerRow: pdfFooterRow,
        rightAlignColumns: [2, 8],
      },
    );
  }

  return { count: sorted.length, total: totalAmount, filename };
}

export async function downloadDonationReceiptPDF(
  donation: Donation,
  settings: MandalSettings,
): Promise<void> {
  const { default: jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
  const width = doc.internal.pageSize.getWidth();

  // Top saffron & gold header stripe
  doc.setFillColor(234, 88, 12);
  doc.rect(0, 0, width, 6, 'F');
  doc.setFillColor(245, 158, 11);
  doc.rect(0, 6, width, 1.5, 'F');

  // Mandal Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(194, 65, 12);
  doc.text('|| SHREE GANESHAYA NAMAH ||', width / 2, 16, { align: 'center' });

  doc.setFontSize(14);
  doc.setTextColor(28, 25, 23);
  doc.text(settings.mandalName, width / 2, 23, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(87, 83, 78);
  doc.text(settings.address, width / 2, 28.5, { align: 'center' });
  doc.text(
    `Reg. No: ${settings.registrationNumber}  |  Phone: ${settings.contactPhone}`,
    width / 2,
    33,
    { align: 'center' },
  );

  doc.setDrawColor(231, 225, 216);
  doc.line(12, 37, width - 12, 37);

  // Title & Receipt Meta
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(234, 88, 12);
  doc.text('OFFICIAL DONATION RECEIPT', width / 2, 44, { align: 'center' });

  doc.setFontSize(9.5);
  doc.setTextColor(28, 25, 23);
  doc.text(`Receipt No: ${donation.receiptNo}`, 12, 52);
  doc.text(`Date: ${formatDate(donation.date)}`, width - 12, 52, { align: 'right' });

  // Details Box
  doc.setFillColor(250, 248, 245);
  doc.setDrawColor(231, 225, 216);
  doc.roundedRect(12, 57, width - 24, 72, 2, 2, 'FD');

  const lines: [string, string][] = [
    ['Received With Thanks From', donation.donorName],
    ['Contact Number', donation.donorPhone],
    ['Donation Category', donation.category],
    ['Purpose / Seva', donation.purpose],
    ['Payment Method', `${donation.paymentMethod} (${donation.status})`],
    ['Amount (INR)', `Rs. ${donation.amount.toLocaleString('en-IN')}/-`],
    ['Amount in Words', numberToIndianWords(donation.amount)],
  ];

  let y = 66;
  lines.forEach(([label, val]) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(87, 83, 78);
    doc.text(`${label}:`, 17, y);

    doc.setFont('helvetica', label.startsWith('Amount (INR)') ? 'bold' : 'normal');
    doc.setFontSize(label.startsWith('Amount (INR)') ? 10.5 : 9);
    doc.setTextColor(28, 25, 23);
    const wrapped = doc.splitTextToSize(val, width - 74);
    doc.text(wrapped, 60, y);
    y += Math.max(8, wrapped.length * 4.5 + 3.5);
  });

  // Footer & Signature
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8.5);
  doc.setTextColor(87, 83, 78);
  doc.text('May Lord Ganesha bless you and your family with peace and prosperity.', width / 2, 142, {
    align: 'center',
  });

  doc.setDrawColor(168, 162, 158);
  doc.line(16, 168, 58, 168);
  doc.line(width - 58, 168, width - 16, 168);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(28, 25, 23);
  doc.text(`Recorded By: ${donation.recordedBy}`, 37, 173, { align: 'center' });
  doc.text('Authorized Treasurer', width - 37, 173, { align: 'center' });

  doc.save(`Receipt_${donation.receiptNo}.pdf`);
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
