import React from 'react';
import { AlertCircle, CheckCircle2, HelpCircle, RefreshCw, Terminal } from 'lucide-react';
import type { IntegrationStatusPayload } from '../types/dashboard';

interface IntegrationStatusViewProps {
  status: IntegrationStatusPayload | null;
  checking: boolean;
  onRecheck: () => Promise<void>;
  onOpenSettings: () => void;
}

export const IntegrationStatusView: React.FC<IntegrationStatusViewProps> = ({
  status,
  checking,
  onRecheck,
  onOpenSettings,
}) => {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F4F5]">Integration Status</h1>
          <p className="text-xs text-[#8E929B] mt-1">
            Реальная диагностика подключения Express, SQLite, GeoLeadScraper API, MCP, Chrome и расширения.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenSettings}
            className="h-9 px-3.5 rounded-lg bg-[#1A1B1F] border border-[#272930] hover:border-[#353842] text-xs font-medium text-[#E4E4E7]"
          >
            GeoLeadScraper Settings
          </button>
          <button
            type="button"
            disabled={checking}
            onClick={onRecheck}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#FF7A45] hover:bg-[#FF682C] text-[#141518] text-xs font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            <span>{checking ? 'Checking...' : 'Recheck Connections'}</span>
          </button>
        </div>
      </div>

      {status && (
        <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <span className="text-[#8E929B]">Target Backend URL: </span>
            <span className="font-mono text-[#E4E4E7]">{status.backendUrl}</span>
          </div>
          <div>
            <span className="text-[#8E929B]">MCP Bridge: </span>
            <span className="font-mono text-[#E4E4E7]">{status.mcpServerPath}</span>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(status?.components ?? []).map((comp) => {
          const isConnected = comp.status === 'connected';
          const isUnknown = comp.status === 'unknown';
          return (
            <article
              key={comp.id}
              className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-[#F4F4F5]">{comp.name}</h2>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                    isConnected
                      ? 'bg-[#22C55E]/15 text-[#22C55E]'
                      : isUnknown
                        ? 'bg-[#F59E0B]/15 text-[#F59E0B]'
                        : 'bg-[#EF4444]/15 text-[#EF4444]'
                  }`}
                >
                  {isConnected ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : isUnknown ? (
                    <HelpCircle className="w-3.5 h-3.5" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {comp.status === 'connected'
                      ? 'Connected'
                      : comp.status === 'unknown'
                        ? 'Unknown'
                        : 'Disconnected'}
                  </span>
                </span>
              </div>

              <p className="text-xs text-[#A1A5B0] leading-relaxed">{comp.detail}</p>

              {comp.instructions && (
                <div className="rounded-lg bg-[#141518] border border-[#262830] p-3 text-[11px] text-[#E4E4E7] flex items-start gap-2">
                  <Terminal className="w-3.5 h-3.5 text-[#FF7A45] shrink-0 mt-0.5" />
                  <span>{comp.instructions}</span>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {/* Setup guide */}
      <section className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-5 space-y-2 text-xs">
        <h2 className="font-display text-sm font-semibold text-[#F4F4F5]">
          Как подключить GeoLeadScraper к LeadHunter
        </h2>
        <ol className="list-decimal list-inside space-y-1.5 text-[#A1A5B0]">
          <li>
            Запустите GeoLeadScraper API на порту <code className="text-[#E4E4E7]">5050</code>:{' '}
            <code className="text-[#E4E4E7]">cd apps/api &amp;&amp; pnpm --filter mapscan_api start:dev</code>.
          </li>
          <li>
            Соберите и загрузите Chrome-расширение GeoLeadScraper (<code className="text-[#E4E4E7]">apps/extension/dist</code>) через{' '}
            <code className="text-[#E4E4E7]">chrome://extensions</code> (режим разработчика).
          </li>
          <li>
            В окне расширения откройте <strong>Settings</strong> и задайте <strong>Backend URL</strong>:{' '}
            <code className="text-[#E4E4E7]">http://localhost:5050</code>. Держите Chrome открытым.
          </li>
          <li>
            Нажмите <strong>Recheck Connections</strong> выше — затем перейдите в{' '}
            <strong>Search Companies</strong> и запустите сбор.
          </li>
        </ol>
      </section>
    </div>
  );
};
