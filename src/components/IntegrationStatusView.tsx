import React from 'react';
import { AlertCircle, CheckCircle2, HelpCircle, RefreshCw, Terminal } from 'lucide-react';
import type {
  EngineRuntimeDiagnostics,
  EngineSourceAvailability,
  IntegrationStatusPayload,
} from '../types/dashboard';

interface IntegrationStatusViewProps {
  status: IntegrationStatusPayload | null;
  engineSources?: EngineSourceAvailability[];
  engineDiagnostics?: EngineRuntimeDiagnostics | null;
  checking: boolean;
  onRecheck: () => Promise<void>;
  onOpenSettings: () => void;
}

export const IntegrationStatusView: React.FC<IntegrationStatusViewProps> = ({
  status,
  engineSources = [],
  engineDiagnostics,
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
            Реальная диагностика подключения Express, SQLite, Multi-Source Engine адаптеров, GeoLeadScraper и Runtime.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenSettings}
            className="h-9 px-3.5 rounded-lg bg-[#1A1B1F] border border-[#272930] hover:border-[#353842] text-xs font-medium text-[#E4E4E7]"
          >
            Settings &amp; Secrets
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
            <span className="text-[#8E929B]">Target GeoLeadScraper URL: </span>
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

      {engineSources.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-base font-semibold text-[#F4F4F5]">
            Multi-Source Engine Adapters
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {engineSources.map((src) => (
              <div
                key={src.source}
                className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#F4F4F5]">{src.name}</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                      src.status === 'connected'
                        ? 'bg-[#22C55E]/15 text-[#22C55E]'
                        : src.status === 'disconnected'
                          ? 'bg-[#EF4444]/15 text-[#EF4444]'
                          : 'bg-[#F59E0B]/15 text-[#F59E0B]'
                    }`}
                  >
                    {src.status === 'connected'
                      ? 'Connected'
                      : src.status === 'disconnected'
                        ? 'Disconnected'
                        : 'Not Verified'}
                  </span>
                </div>
                <div className="text-[11px] text-[#8E929B]">{src.detail}</div>
              </div>
            ))}
          </div>
          {engineDiagnostics && (
            <div className="rounded-xl bg-[#1A1B1F] border border-[#25272D] p-4 text-xs text-[#A1A5B0]">
              Node {engineDiagnostics.nodeVersion} · Python 3:{' '}
              {engineDiagnostics.python.available ? engineDiagnostics.python.version || 'yes' : 'no'} · Chromium:{' '}
              {engineDiagnostics.chromium.available ? 'available' : 'not installed'} (
              {engineDiagnostics.chromium.estimatedFootprintNote})
            </div>
          )}
        </section>
      )}
    </div>
  );
};

