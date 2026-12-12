import { GoogleGenAI, Type } from '@google/genai';
import type { DatabaseSync } from 'node:sqlite';

export type AiProvider = 'gemini' | 'groq';

export interface StructuredAiAnalysis {
  lead_score: number;
  summary: string;
  website_assessment: string;
  opportunities: string[];
  recommended_offer: string;
  data_gaps: string[];
  confidence_note: string;
}

export class AiServiceError extends Error {
  status: number;
  code: 'API_KEY_MISSING' | 'RATE_LIMIT' | 'UPSTREAM_ERROR' | 'INVALID_AI_RESPONSE';

  constructor(
    status: number,
    code: 'API_KEY_MISSING' | 'RATE_LIMIT' | 'UPSTREAM_ERROR' | 'INVALID_AI_RESPONSE',
    message: string,
  ) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getProviderAvailability(): {
  geminiConfigured: boolean;
  groqConfigured: boolean;
} {
  const gemKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  const groqKey = process.env.GROQ_API_KEY?.trim() ?? '';
  return {
    geminiConfigured: Boolean(gemKey && gemKey !== 'MY_GEMINI_API_KEY'),
    groqConfigured: Boolean(groqKey),
  };
}

export function validateAiAnalysisJson(raw: unknown): StructuredAiAnalysis {
  if (!raw || typeof raw !== 'object') {
    throw new AiServiceError(502, 'INVALID_AI_RESPONSE', 'AI returned non-object JSON.');
  }
  const obj = raw as Record<string, unknown>;
  const leadScore = Number(obj.lead_score);
  if (!Number.isFinite(leadScore) || leadScore < 0 || leadScore > 100) {
    throw new AiServiceError(502, 'INVALID_AI_RESPONSE', 'AI returned invalid lead_score outside 0-100.');
  }
  if (typeof obj.summary !== 'string' || !obj.summary.trim()) {
    throw new AiServiceError(502, 'INVALID_AI_RESPONSE', 'AI response missing summary.');
  }
  if (typeof obj.website_assessment !== 'string' || !obj.website_assessment.trim()) {
    throw new AiServiceError(502, 'INVALID_AI_RESPONSE', 'AI response missing website_assessment.');
  }
  if (!Array.isArray(obj.opportunities)) {
    throw new AiServiceError(502, 'INVALID_AI_RESPONSE', 'AI response missing opportunities array.');
  }
  if (typeof obj.recommended_offer !== 'string' || !obj.recommended_offer.trim()) {
    throw new AiServiceError(502, 'INVALID_AI_RESPONSE', 'AI response missing recommended_offer.');
  }
  if (!Array.isArray(obj.data_gaps)) {
    throw new AiServiceError(502, 'INVALID_AI_RESPONSE', 'AI response missing data_gaps array.');
  }
  if (typeof obj.confidence_note !== 'string' || !obj.confidence_note.trim()) {
    throw new AiServiceError(502, 'INVALID_AI_RESPONSE', 'AI response missing confidence_note.');
  }

  return {
    lead_score: Math.round(leadScore),
    summary: obj.summary.trim(),
    website_assessment: obj.website_assessment.trim(),
    opportunities: obj.opportunities.map((o) => String(o).trim()).filter(Boolean),
    recommended_offer: obj.recommended_offer.trim(),
    data_gaps: obj.data_gaps.map((g) => String(g).trim()).filter(Boolean),
    confidence_note: obj.confidence_note.trim(),
  };
}

function buildVerifiedContextPrompt(
  business: Record<string, unknown>,
  latestAudit: Record<string, unknown> | undefined,
): string {
  const verifiedPayload = {
    company: {
      name: business.name,
      category: business.category,
      city: business.city,
      address: business.address,
      phone: business.phone ?? 'Unknown / Not Verified',
      email: business.email ?? 'Unknown / Not Verified',
      website: business.website ?? 'Unknown / Not Verified',
      website_status: business.website_status,
      activity_status: business.activity_status,
      rating: business.rating ?? 'Unknown / Not Verified',
      reviews_count: business.reviews_count ?? 'Unknown / Not Verified',
      source: business.source,
      source_date: business.source_date,
    },
    website_audit: latestAudit
      ? {
          url_checked: latestAudit.url_checked,
          reachable: Boolean(latestAudit.reachable),
          http_status: latestAudit.http_status,
          response_time_ms: latestAudit.response_time_ms,
          is_https: Boolean(latestAudit.is_https),
          page_title: latestAudit.page_title ?? 'Missing',
          has_meta_description: Boolean(latestAudit.has_meta_description),
          has_viewport_meta: Boolean(latestAudit.has_viewport_meta),
          has_h1: Boolean(latestAudit.has_h1),
          audit_score: latestAudit.audit_score,
          is_weak: Boolean(latestAudit.is_weak),
          detected_issues: JSON.parse(String(latestAudit.issues_json || '[]')),
          checked_at: latestAudit.checked_at,
        }
      : 'Not Audited Yet (Unknown / Not Verified)',
  };

  return `Analyze this B2B lead strictly from the verified facts below.
RULES:
1. NEVER invent company budget, revenue, profit, employee count, branch count, social media activity, client count, or unverified website problems.
2. If information is missing or unaudited, explicitly list it under data_gaps as "Unknown / Not Verified" and base lead_score only on verified signals (presence/absence of website, verified audit issues, rating/reviews if present, contactability).
3. If an insight is an inference rather than a direct fact, label it as "[Assumption]" inside the text.
4. Return pure JSON matching the required schema.

VERIFIED DATA:
${JSON.stringify(verifiedPayload, null, 2)}`;
}

async function callGeminiProvider(prompt: string): Promise<{ model: string; parsed: StructuredAiAnalysis }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiServiceError(
      400,
      'API_KEY_MISSING',
      'API не настроен. Добавьте ключ Gemini или Groq в настройках (Settings > Secrets).',
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const model = 'gemini-4-hydrogen';

  try {
    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction:
          'You are a factual B2B lead qualification analyst. Never fabricate metrics or unverified facts. Return strict JSON.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            lead_score: { type: Type.INTEGER },
            summary: { type: Type.STRING },
            website_assessment: { type: Type.STRING },
            opportunities: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommended_offer: { type: Type.STRING },
            data_gaps: { type: Type.ARRAY, items: { type: Type.STRING } },
            confidence_note: { type: Type.STRING },
          },
          required: [
            'lead_score',
            'summary',
            'website_assessment',
            'opportunities',
            'recommended_offer',
            'data_gaps',
            'confidence_note',
          ],
        },
      },
    });

    const text = (response.text ?? '').trim();
    if (!text) {
      throw new AiServiceError(502, 'INVALID_AI_RESPONSE', 'Gemini returned an empty response.');
    }
    const rawJson = JSON.parse(text) as unknown;
    return { model, parsed: validateAiAnalysisJson(rawJson) };
  } catch (err) {
    if (err instanceof AiServiceError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
      throw new AiServiceError(429, 'RATE_LIMIT', 'Достигнут лимит запросов. Попробуйте позже.');
    }
    if (msg.includes('401') || msg.includes('403') || msg.includes('API_KEY_INVALID')) {
      throw new AiServiceError(
        401,
        'API_KEY_MISSING',
        'API ключ отклонен провайдером. Проверьте GEMINI_API_KEY в Settings > Secrets.',
      );
    }
    throw new AiServiceError(502, 'UPSTREAM_ERROR', `Ошибка Gemini API: ${msg}`);
  }
}

async function callGroqProvider(prompt: string): Promise<{ model: string; parsed: StructuredAiAnalysis }> {
  const apiKey = process.env.GROQ_API_KEY?.trim() ?? '';
  if (!apiKey) {
    throw new AiServiceError(
      400,
      'API_KEY_MISSING',
      'API не настроен. Добавьте ключ Gemini или Groq в настройках (Settings > Secrets).',
    );
  }

  const model = 'llama-3.3-70b-versatile';
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(20000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You are a factual B2B lead qualification analyst. Output valid JSON with keys: lead_score (integer 0-100), summary (string), website_assessment (string), opportunities (string[]), recommended_offer (string), data_gaps (string[]), confidence_note (string). Never fabricate facts.',
        },
        { role: 'user', content: prompt },
      ],
    }),
  });

  if (res.status === 429) {
    throw new AiServiceError(429, 'RATE_LIMIT', 'Достигнут лимит запросов. Попробуйте позже.');
  }
  if (res.status === 401 || res.status === 403) {
    throw new AiServiceError(
      401,
      'API_KEY_MISSING',
      'API ключ Groq отклонён. Проверьте GROQ_API_KEY в Settings > Secrets.',
    );
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new AiServiceError(502, 'UPSTREAM_ERROR', `Ошибка Groq API (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim() ?? '';
  if (!content) {
    throw new AiServiceError(502, 'INVALID_AI_RESPONSE', 'Groq returned an empty response.');
  }
  const rawJson = JSON.parse(content) as unknown;
  return { model, parsed: validateAiAnalysisJson(rawJson) };
}

export async function runRealAiAnalysis(
  db: DatabaseSync,
  businessId: number,
  provider: AiProvider,
): Promise<{
  id: number;
  business_id: number;
  provider: AiProvider;
  model: string;
  analyzed_at: string;
  analysis: StructuredAiAnalysis;
}> {
  const business = db
    .prepare('SELECT * FROM businesses WHERE id = ?')
    .get(businessId) as Record<string, unknown> | undefined;

  if (!business) {
    throw new AiServiceError(404, 'UPSTREAM_ERROR', 'Компания не найдена в базе данных.');
  }

  const latestAudit = db
    .prepare('SELECT * FROM website_audits WHERE business_id = ? ORDER BY id DESC LIMIT 1')
    .get(businessId) as Record<string, unknown> | undefined;

  const prompt = buildVerifiedContextPrompt(business, latestAudit);
  const { model, parsed } =
    provider === 'groq' ? await callGroqProvider(prompt) : await callGeminiProvider(prompt);

  const analyzedAt = new Date().toISOString();
  let insertedId = 0;

  db.exec('BEGIN');
  try {
    const info = db
      .prepare(`
        INSERT INTO ai_analyses (
          business_id, provider, model, lead_score, summary, website_assessment,
          opportunities_json, recommended_offer, data_gaps_json, confidence_note, analyzed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        businessId,
        provider,
        model,
        parsed.lead_score,
        parsed.summary,
        parsed.website_assessment,
        JSON.stringify(parsed.opportunities),
        parsed.recommended_offer,
        JSON.stringify(parsed.data_gaps),
        parsed.confidence_note,
        analyzedAt,
      );
    insertedId = Number(info.lastInsertRowid);

    db.prepare('UPDATE businesses SET lead_score = ?, updated_at = ? WHERE id = ?').run(
      parsed.lead_score,
      analyzedAt,
      businessId,
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    id: insertedId,
    business_id: businessId,
    provider,
    model,
    analyzed_at: analyzedAt,
    analysis: parsed,
  };
}

export async function testAiProviderConnection(provider: AiProvider): Promise<{
  ok: boolean;
  provider: AiProvider;
  model: string;
  message: string;
}> {
  if (provider === 'groq') {
    const apiKey = process.env.GROQ_API_KEY?.trim() ?? '';
    if (!apiKey) {
      throw new AiServiceError(
        400,
        'API_KEY_MISSING',
        'API не настроен. Добавьте ключ Gemini или Groq в настройках (Settings > Secrets).',
      );
    }
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new AiServiceError(res.status, 'UPSTREAM_ERROR', `Groq API check failed with HTTP ${res.status}`);
    }
    return {
      ok: true,
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      message: 'Groq API connection verified.',
    };
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiServiceError(
      400,
      'API_KEY_MISSING',
      'API не настроен. Добавьте ключ Gemini или Groq в настройках (Settings > Secrets).',
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
  try {
    const res = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: 'Reply with OK',
    });
    return {
      ok: Boolean(res.text),
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      message: 'Gemini API connection verified.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
      throw new AiServiceError(429, 'RATE_LIMIT', 'Достигнут лимит запросов. Попробуйте позже.');
    }
    throw new AiServiceError(502, 'UPSTREAM_ERROR', `Gemini API check failed: ${msg}`);
  }
}
