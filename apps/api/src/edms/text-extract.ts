import * as path from 'path';

/** Most text kept per version for search; enough for long circulars and reports. */
const MAX_TEXT = 2_000_000;

/**
 * Pulls the readable text out of a file for full-text search: PDF (text layer), Word, Excel, PowerPoint, plain text and CSV.
 * Returns null for files without a text layer (scanned PDFs, images): those wait for OCR.
 */
export async function extractText(fileName: string, buffer: Buffer): Promise<string | null> {
  const ext = path.extname(fileName).slice(1).toLowerCase();
  let text: string | null = null;
  if (ext === 'pdf') {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const r = await parser.getText();
      text = r.text.replace(/-- \d+ of \d+ --/g, ' ');
    } finally {
      await parser.destroy();
    }
  } else if (ext === 'docx') {
    const mammoth = await import('mammoth');
    text = (await mammoth.extractRawText({ buffer })).value;
  } else if (ext === 'xlsx') {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const parts: string[] = [];
    wb.eachSheet((ws) => {
      parts.push(ws.name);
      ws.eachRow((row) => row.eachCell((c) => { if (c.text) parts.push(c.text); }));
    });
    text = parts.join(' ');
  } else if (ext === 'pptx') {
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(buffer);
    const slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort();
    const parts: string[] = [];
    for (const s of slides) {
      const xml = await zip.files[s].async('string');
      parts.push(...[...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]));
    }
    text = parts.join(' ');
  } else if (['txt', 'csv', 'eml'].includes(ext)) {
    text = buffer.toString('utf8');
  }
  if (text === null) return null;
  text = text.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return text ? text.slice(0, MAX_TEXT) : null;
}
