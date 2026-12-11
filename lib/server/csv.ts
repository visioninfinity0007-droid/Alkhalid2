export function csvCell(value: unknown) {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export function csvResponse(filename: string, headers: string[] | null, rows: Array<Array<unknown>>) {
  const outputRows = headers?.length ? [headers, ...rows] : rows;
  const csv = outputRows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
    },
  });
}

