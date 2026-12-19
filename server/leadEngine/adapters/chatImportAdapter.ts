/**
 * ChatImportAdapter — LeadHunter Multi-Source Engine
 *
 * Reference & attribution:
 * - joweich/chat-miner (MIT License: https://github.com/joweich/chat-miner)
 * - Parses user-supplied, lawfully exported chat archives (WhatsApp .txt,
 *   Telegram result.json, Signal .txt, Facebook Messenger .json, Instagram .json)
 *   to surface historical B2B/prospect inquiries. Never accesses private chats directly.
 */
import type { AdapterAvailability, AdapterSearchContext, LeadRecord } from '../types.ts';
import { BaseSourceAdapter } from './baseAdapter.ts';

export type ChatPlatform = 'whatsapp' | 'telegram' | 'signal' | 'facebook' | 'instagram' | 'auto';

export interface ParsedChatMessage {
  timestamp: string;
  author: string;
  message: string;
}

export interface ChatArchiveAnalysis {
  platform: Exclude<ChatPlatform, 'auto'>;
  totalMessages: number;
  uniqueSenders: number;
  leads: LeadRecord[];
}

function decodeMetaLatin1(str: string): string {
  // Facebook & Instagram JSON exports encode UTF-8 strings as escaped latin-1
  try {
    const bytes = new Uint8Array([...str].map((ch) => ch.charCodeAt(0) & 0xff));
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return decoded;
  } catch {
    return str;
  }
}

export function parseChatArchiveContent(
  filename: string,
  content: string,
  platformHint: ChatPlatform = 'auto',
  defaultCity?: string,
  defaultCategory?: string,
): ChatArchiveAnalysis {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error('Chat export file is empty.');
  }

  let detectedPlatform: Exclude<ChatPlatform, 'auto'>;
  const messages: ParsedChatMessage[] = [];

  if (filename.toLowerCase().endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const json = JSON.parse(trimmed) as Record<string, unknown>;

    // Telegram JSON (single chat or batch export)
    if (
      platformHint === 'telegram' ||
      (platformHint === 'auto' &&
        (Array.isArray((json.chats as Record<string, unknown> | undefined)?.list) ||
          (Array.isArray(json.messages) &&
            (json.messages as Array<Record<string, unknown>>).some(
              (m) => 'date_unixtime' in m || 'from' in m,
            ))))
    ) {
      detectedPlatform = 'telegram';
      const rawMsgs: Array<Record<string, unknown>> = [];
      if (Array.isArray(json.messages)) {
        rawMsgs.push(...(json.messages as Array<Record<string, unknown>>));
      } else if (Array.isArray((json.chats as Record<string, unknown> | undefined)?.list)) {
        for (const chat of (json.chats as { list: Array<Record<string, unknown>> }).list) {
          if (Array.isArray(chat.messages)) {
            rawMsgs.push(...(chat.messages as Array<Record<string, unknown>>));
          }
        }
      }
      for (const m of rawMsgs) {
        if (!m.from || m.text === undefined) continue;
        const text =
          typeof m.text === 'string'
            ? m.text
            : Array.isArray(m.text)
              ? m.text
                  .map((seg) => (typeof seg === 'string' ? seg : String((seg as { text?: string }).text || '')))
                  .join(' ')
              : '';
        if (!text.trim()) continue;
        const unix = Number(m.date_unixtime);
        const ts = Number.isFinite(unix) && unix > 0 ? new Date(unix * 1000).toISOString() : String(m.date || new Date().toISOString());
        messages.push({
          timestamp: ts,
          author: String(m.from).trim(),
          message: text.trim(),
        });
      }
    } else if (Array.isArray(json.messages)) {
      // Facebook Messenger or Instagram JSON
      const isIg =
        platformHint === 'instagram' ||
        filename.toLowerCase().includes('instagram') ||
        (json.participants as Array<Record<string, unknown>> | undefined)?.some((p) => 'name' in p && !('is_still_participant' in json));
      detectedPlatform = isIg && platformHint !== 'facebook' ? 'instagram' : 'facebook';
      const igSystemFlags = [
        'to your message',
        'in the poll.',
        'created a poll:',
        'liked a message',
        'This poll is no longer available.',
      ];

      for (const m of json.messages as Array<Record<string, unknown>>) {
        if (typeof m.content !== 'string' || typeof m.sender_name !== 'string') continue;
        if (detectedPlatform === 'instagram' && igSystemFlags.some((f) => String(m.content).includes(f))) {
          continue;
        }
        const author = decodeMetaLatin1(m.sender_name).trim();
        const body = decodeMetaLatin1(m.content).trim();
        if (!author || !body) continue;
        const tsMs = Number(m.timestamp_ms);
        const ts = Number.isFinite(tsMs) ? new Date(tsMs).toISOString() : new Date().toISOString();
        messages.push({ timestamp: ts, author, message: body });
      }
    } else {
      throw new Error('Unrecognized JSON chat archive format. Expected Telegram, Messenger, or Instagram export.');
    }
  } else {
    // Text format: Signal or WhatsApp (following chat-miner line-continuation rules)
    const lines = trimmed.split(/\r?\n/);
    const signalRegex = /^\[(\d{4}-\d{2}-\d{2}),\s*(\d{2}:\d{2})\]\s*([^:]+):\s*(.*)$/;
    const waBracketRegex = /^[\u200e]?\[(\d{1,4}[./-]\d{1,2}[./-]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:[\s\u202f]*[AP]M)?)\]\s*([^:]+):\s*(.*)$/i;
    const waDashRegex = /^[\u200e]?(\d{1,4}[./-]\d{1,2}[./-]\d{2,4},?\s+\d{1,2}:\d{2}(?:[\s\u202f]*[AP]M)?)\s*-\s*([^:]+):\s*(.*)$/i;

    const looksSignal =
      platformHint === 'signal' ||
      (platformHint === 'auto' && lines.slice(0, 10).some((l) => signalRegex.test(l)));

    detectedPlatform = looksSignal ? 'signal' : 'whatsapp';

    for (const rawLine of lines) {
      const line = rawLine.replace(/\u200e/g, '').trim();
      if (!line) continue;

      const sig = looksSignal ? line.match(signalRegex) : null;
      const waB = !looksSignal ? line.match(waBracketRegex) : null;
      const waD = !looksSignal && !waB ? line.match(waDashRegex) : null;

      if (sig) {
        messages.push({
          timestamp: `${sig[1]}T${sig[2]}:00.000Z`,
          author: sig[3].trim(),
          message: sig[4].trim(),
        });
      } else if (waB) {
        messages.push({
          timestamp: waB[1].trim(),
          author: waB[2].trim(),
          message: waB[3].trim(),
        });
      } else if (waD) {
        messages.push({
          timestamp: waD[1].trim(),
          author: waD[2].trim(),
          message: waD[3].trim(),
        });
      } else if (messages.length > 0) {
        // Multi-line message continuation
        messages[messages.length - 1].message += ` ${line}`;
      }
    }
  }

  // Group inquiries by unique author and extract public contact hints from their messages
  const bySender = new Map<
    string,
    {
      count: number;
      firstSeen: string;
      lastSeen: string;
      phones: Set<string>;
      emails: Set<string>;
      websites: Set<string>;
      snippets: string[];
    }
  >();

  const emailRe = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const urlRe = /https?:\/\/[^\s<>"{}|\\^`[\]]+/gi;
  const phoneRe = /(?:\+?\d[\d\s\-()]{7,16}\d)/g;

  for (const msg of messages) {
    if (!msg.author) continue;
    let bucket = bySender.get(msg.author);
    if (!bucket) {
      bucket = {
        count: 0,
        firstSeen: msg.timestamp,
        lastSeen: msg.timestamp,
        phones: new Set(),
        emails: new Set(),
        websites: new Set(),
        snippets: [],
      };
      bySender.set(msg.author, bucket);
    }
    bucket.count++;
    bucket.lastSeen = msg.timestamp;
    if (bucket.snippets.length < 3 && msg.message.length >= 6) {
      bucket.snippets.push(msg.message.slice(0, 180));
    }

    for (const em of msg.message.match(emailRe) || []) bucket.emails.add(em.toLowerCase());
    for (const u of msg.message.match(urlRe) || []) bucket.websites.add(u.replace(/[.,;)]+$/, ''));
    for (const ph of msg.message.match(phoneRe) || []) {
      const cleaned = ph.trim();
      if (/^\d{4}-\d{2}-\d{2}\s+\d{2}/.test(cleaned) || /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(cleaned)) {
        continue;
      }
      const digits = cleaned.replace(/\D/g, '');
      if (digits.length >= 9 && digits.length <= 15) {
        bucket.phones.add(cleaned);
      }
    }
  }

  const now = new Date().toISOString();
  const leads: LeadRecord[] = [];
  for (const [author, info] of bySender.entries()) {
    const phone = Array.from(info.phones)[0] || null;
    const email = Array.from(info.emails)[0] || null;
    const website = Array.from(info.websites)[0] || null;
    const prov: Record<string, string> = { name: 'chat_import' };
    if (phone) prov.phone = 'chat_import';
    if (email) prov.email = 'chat_import';
    if (website) prov.website = 'chat_import';

    leads.push({
      source: 'chat_import',
      source_record_id: `${detectedPlatform}:${author.toLowerCase()}`,
      source_url: null,
      name: author,
      business_type: defaultCategory || `Chat Prospect (${detectedPlatform})`,
      description: `Messages: ${info.count}. Recent inquiry: ${info.snippets.join(' | ')}`,
      country: null,
      city: defaultCity || 'Unknown',
      address: 'Unknown',
      latitude: null,
      longitude: null,
      phone,
      email,
      website,
      social_links: [],
      rating: null,
      review_count: info.count,
      opening_hours: null,
      seller_type: 'Unknown Seller Type',
      listing_type: `Chat Export (${detectedPlatform})`,
      discovered_at: info.firstSeen || now,
      last_seen_at: info.lastSeen || now,
      verification_status: 'unverified',
      field_provenance: prov,
    });
  }

  return {
    platform: detectedPlatform,
    totalMessages: messages.length,
    uniqueSenders: bySender.size,
    leads,
  };
}

export class ChatImportAdapter extends BaseSourceAdapter {
  readonly sourceId = 'chat_import' as const;
  readonly displayName = 'Chat Miner (Exported Archives)';
  readonly license = 'MIT (joweich/chat-miner reference)';
  readonly supportsProgress = true;
  readonly supportsCancel = false;

  async checkAvailability(): Promise<AdapterAvailability> {
    return {
      source: 'chat_import',
      name: 'Chat Miner (Exported Archives)',
      status: 'connected',
      mode: 'Local Archive Parser (WhatsApp, Telegram, Signal, Messenger, Instagram)',
      license: this.license,
      supportsProgress: true,
      supportsCancel: false,
      detail:
        'Built-in TypeScript archive parser ready. Processes user-exported chat files without external chat access.',
      limitations: [
        'Not a live internet scraper; only processes lawfully exported archives uploaded by the user.',
      ],
    };
  }

  protected async executeSearch(_ctx: AdapterSearchContext): Promise<LeadRecord[]> {
    throw new Error(
      'Chat Miner processes uploaded chat export archives via the Import Chat Archive panel, not live web search.',
    );
  }
}
