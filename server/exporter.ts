import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import PDFDocument from 'pdfkit';
import * as XLSX from 'xlsx';
import { getDashboardData } from './queries.ts';

function resolveCyrillicFontPaths(): { regular: string | null; bold: string | null } {
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const regularCandidates = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-Regular.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf',
    `${winDir}\\Fonts\\arial.ttf`,
    `${winDir}\\Fonts\\segoeui.ttf`,
    `${winDir}\\Fonts\\tahoma.ttf`,
    '/System/Library/Fonts/Supplemental/Arial.ttf',
  ];
  const boldCandidates = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf',
    `${winDir}\\Fonts\\arialbd.ttf`,
    `${winDir}\\Fonts\\segoeuib.ttf`,
    `${winDir}\\Fonts\\tahomabd.ttf`,
    '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  ];
  const regular = regularCandidates.find((p) => fs.existsSync(p)) ?? null;
  const bold = boldCandidates.find((p) => fs.existsSync(p)) ?? regular;
  return { regular, bold };
}

export function buildBusinessesXlsxBuffer(businesses: Array<Record<string, unknown>>): Buffer {
  const rows = businesses.map((b) => ({
    ID: b.id,
    'Company Name': b.name,
    Category: b.category,
    City: b.city,
    Address: b.address,
    Phone: b.phone || 'Unknown / Not Verified',
    Email: b.email || 'Unknown / Not Verified',
    Website: b.website || 'Unknown / Not Verified',
    'Website Status': b.website_status,
    'Activity Status': b.activity_status,
    Rating: b.rating ?? '',
    Reviews: b.reviews_count ?? '',
    'Audit Score': b.audit_score ?? '',
    'Lead Score': b.lead_score ?? '',
    'Priority Tier': b.priority_tier ?? '',
    'Need Score': b.need_score ?? '',
    'Commercial Score': b.commercial_score ?? '',
    'Activity Score': b.activity_score ?? '',
    'Contactability Score': b.contactability_score ?? '',
    Source: b.source,
    'Source Date': b.source_date,
  }));

  const sheet = XLSX.utils.json_to_sheet(rows);
  sheet['!cols'] = [
    { wch: 6 },
    { wch: 28 },
    { wch: 20 },
    { wch: 16 },
    { wch: 28 },
    { wch: 18 },
    { wch: 24 },
    { wch: 28 },
    { wch: 16 },
    { wch: 16 },
    { wch: 8 },
    { wch: 9 },
    { wch: 11 },
    { wch: 11 },
    { wch: 12 },
    { wch: 11 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 20 },
    { wch: 20 },
  ];
  if (rows.length > 0) {
    sheet['!autofilter'] = { ref: `A1:U${rows.length + 1}` };
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Leads Database');
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Uint8Array);
}

function renderPdfToBuffer(build: (doc: PDFKit.PDFDocument, fonts: { regular: string; bold: string }) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const { regular, bold } = resolveCyrillicFontPaths();
    let regularName = 'Helvetica';
    let boldName = 'Helvetica-Bold';
    if (regular) {
      doc.registerFont('CyrRegular', regular);
      regularName = 'CyrRegular';
    }
    if (bold) {
      doc.registerFont('CyrBold', bold);
      boldName = 'CyrBold';
    }
    doc.font(regularName);
    build(doc, { regular: regularName, bold: boldName });
    doc.end();
  });
}

export async function buildDatabasePdfBuffer(
  db: DatabaseSync,
  businesses: Array<Record<string, unknown>>,
): Promise<Buffer> {
  const dashboard = getDashboardData(db);
  return renderPdfToBuffer((doc, fonts) => {
    doc.font(fonts.bold).fontSize(18).fillColor('#111214').text('LeadHunter / Buildly Analytics — Отчёт по базе лидов');
    doc.font(fonts.regular).fontSize(9).fillColor('#52555E').text(`Сформировано из SQLite: ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`);
    doc.moveDown(1);

    doc.font(fonts.bold).fontSize(12).fillColor('#111214').text('Ключевые показатели (KPI)');
    doc.font(fonts.regular).fontSize(10).fillColor('#22242A');
    doc.text(`Всего компаний: ${dashboard.kpis.totalCompanies} | Активных: ${dashboard.kpis.activeBusinesses}`);
    doc.text(`Без сайта: ${dashboard.kpis.withoutWebsite} | Слабый/недоступный сайт: ${dashboard.kpis.weakWebsites}`);
    doc.text(`Проверено сайтов: ${dashboard.kpis.auditedCount} | AI-анализов: ${dashboard.kpis.analyzedCount} | Средний Lead Score: ${dashboard.kpis.avgLeadScore ?? '—'}`);
    doc.moveDown(1);

    doc.font(fonts.bold).fontSize(12).text(`Список компаний (${Math.min(businesses.length, 60)} показаны)`);
    doc.moveDown(0.4);

    for (const b of businesses.slice(0, 60)) {
      doc.font(fonts.bold).fontSize(10).fillColor('#111214').text(
        `${String(b.name)} (${String(b.category)} · ${String(b.city)})`,
      );
      doc.font(fonts.regular).fontSize(9).fillColor('#444750').text(
        `Lead Score: ${b.lead_score ?? '—'}/100 | Tier: ${b.priority_tier ?? '—'} | Audit: ${b.audit_score ?? '—'}/100 | Сайт: ${b.website || 'Нет'} (${b.website_status}) | Тел: ${b.phone || '—'}`,
      );
      doc.moveDown(0.4);
    }
  });
}

export async function buildSingleBusinessPdfBuffer(
  db: DatabaseSync,
  businessId: number,
): Promise<Buffer> {
  const b = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as
    | Record<string, unknown>
    | undefined;
  if (!b) {
    throw new Error('Company not found.');
  }

  const latestAudit = db
    .prepare('SELECT * FROM website_audits WHERE business_id = ? ORDER BY id DESC LIMIT 1')
    .get(businessId) as Record<string, unknown> | undefined;
  const latestAi = db
    .prepare('SELECT * FROM ai_analyses WHERE business_id = ? ORDER BY id DESC LIMIT 1')
    .get(businessId) as Record<string, unknown> | undefined;
  const contacts = db
    .prepare('SELECT type, value, source FROM contacts WHERE business_id = ?')
    .all(businessId) as Array<{ type: string; value: string; source: string }>;

  return renderPdfToBuffer((doc, fonts) => {
    doc.font(fonts.bold).fontSize(18).fillColor('#111214').text(String(b.name));
    doc.font(fonts.regular).fontSize(10).fillColor('#52555E').text(
      `${String(b.category)} · ${String(b.city)} · ${String(b.address)}`,
    );
    doc.moveDown(0.8);

    doc.font(fonts.bold).fontSize(12).fillColor('#111214').text('Скоринг и контакты');
    doc.font(fonts.regular).fontSize(10).fillColor('#22242A');
    doc.text(
      `Lead Score: ${b.lead_score ?? '—'}/100 (Priority ${b.priority_tier ?? '—'}) · Need: ${b.need_score ?? '—'} · Commercial: ${b.commercial_score ?? '—'} · Activity: ${b.activity_score ?? '—'} · Contactability: ${b.contactability_score ?? '—'}`,
    );
    doc.text(`Телефон: ${b.phone || 'Unknown / Not Verified'} | Email: ${b.email || 'Unknown / Not Verified'}`);
    doc.text(`Сайт: ${b.website || 'Absent / Not Verified'} (${b.website_status}) | Рейтинг: ${b.rating ?? '—'} (${b.reviews_count ?? 0} отзывов)`);
    if (contacts.length > 0) {
      doc.text(`Извлечённые контакты: ${contacts.map((c) => `${c.type}: ${c.value}`).join(' | ')}`);
    }
    doc.moveDown(0.8);

    if (latestAudit) {
      doc.font(fonts.bold).fontSize(12).text('Технический аудит сайта');
      doc.font(fonts.regular).fontSize(10);
      const issues = JSON.parse(String(latestAudit.issues_json || '[]')) as string[];
      doc.text(`HTTP ${latestAudit.http_status ?? '—'} · Скорость ${latestAudit.response_time_ms ?? '—'}ms · Audit Score ${latestAudit.audit_score}/100`);
      doc.text(`HTTPS: ${latestAudit.is_https ? 'Да' : 'Нет'} · Viewport: ${latestAudit.has_viewport_meta ? 'Да' : 'Нет'} · Форма: ${latestAudit.has_contact_form ? 'Да' : 'Нет'} · Онлайн-запись: ${latestAudit.has_online_booking ? 'Да' : 'Нет'}`);
      if (issues.length > 0) {
        doc.text(`Проблемы: ${issues.join('; ')}`);
      }
      doc.moveDown(0.8);
    }

    if (latestAi) {
      doc.font(fonts.bold).fontSize(12).text(`AI-анализ (${latestAi.provider}/${latestAi.model})`);
      doc.font(fonts.regular).fontSize(10);
      doc.text(`Резюме: ${String(latestAi.summary)}`);
      doc.moveDown(0.3);
      doc.text(`Оценка сайта: ${String(latestAi.website_assessment)}`);
      doc.moveDown(0.3);
      doc.text(`Рекомендуемый оффер: ${String(latestAi.recommended_offer)}`);
    }
  });
}
