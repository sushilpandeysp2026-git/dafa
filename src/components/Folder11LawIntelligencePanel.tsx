import React, { useState } from 'react';
import { Sparkles, Globe, RefreshCw, ExternalLink, CheckCircle2, ShieldCheck, AlertCircle, KeyRound, Eye, EyeOff } from 'lucide-react';
import type { GroundingSource, LegalRow, StoredDafaSummaryRecord } from '../types';
import { safeFetchJson } from '../utils/safeFetchJson';
import { useUserGeminiKeySession } from '../utils/userGeminiKeySession';

interface Folder11LawIntelligencePanelProps {
  allRows: LegalRow[];
  cachedDafaMap?: Map<string, StoredDafaSummaryRecord>;
  onOpenPdf: (path: string, page: string) => void;
}

export const Folder11LawIntelligencePanel: React.FC<Folder11LawIntelligencePanelProps> = ({
  allRows,
  cachedDafaMap,
  onOpenPdf,
}) => {
  const {
    userApiKey,
    keyStatus,
    keyMessage,
    verifiedMeta,
    isKeyValid,
    setUserApiKey,
    checkApiKey,
  } = useUserGeminiKeySession();
  const [showKey, setShowKey] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [researchResult, setResearchResult] = useState<{
    summary: string;
    missingLaws: string[];
    harmonyTips: string[];
    groundingSources: GroundingSource[];
  } | null>(null);

  const runFolder11Research = async () => {
    if (!isKeyValid) {
      setError(
        'एकीकृत कानुनी विश्लेषण र वेब जाँच चलाउन कृपया तल आफ्नो मान्य Gemini API Key (AIza... वा AQ....) राखी Check थिच्नुहोस्।'
      );
      return;
    }

    setLoading(true);
    setError('');
    try {
      const folder11Rows = allRows.filter(r => r.folder_id === '११.' || r.folder_name?.includes('जोड्नु पर्ने'));
      const sampleTitles = Array.from(new Set(folder11Rows.map(r => r.pdf_name))).slice(0, 15);

      const { ok, data } = await safeFetchJson('/api/gemini/folder11-research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userApiKey: userApiKey.trim(),
          preferredModel: verifiedMeta.model,
          preferredVertexai: verifiedMeta.vertexai,
          existingPdfs: sampleTitles,
        }),
      });

      if (!ok || !data?.success) {
        setError(data?.error || 'फोल्डर ११ कानुनी विश्लेषण तयार गर्न सकिएन।');
        return;
      }

      setResearchResult(data.result);
    } catch (err: any) {
      setError(err?.message || 'सर्भरसँग सम्पर्क हुन सकेन।');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-2xl border border-purple-300 bg-gradient-to-br from-purple-50/70 via-white to-indigo-50/50 p-4 sm:p-5 shadow-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-purple-100 pb-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-purple-600 text-white flex items-center justify-center shadow-xs">
            <Sparkles className="w-4 h-4 text-amber-300" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900 text-sm sm:text-base">
              फोल्डर ११ कानुनी विश्लेषक र कानुन समन्वय (Folder 11 Legal Intelligence)
            </h3>
            <p className="text-xs text-slate-600">
              सबै PDF पढेर कानुन नबाझिने गरी कुन कानुन थप्नुपर्ने र कसरी प्रक्रिया अगाडि बढाउने भन्ने स्वचालित विश्लेषण
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void runFolder11Research()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-700 hover:bg-purple-600 disabled:bg-slate-300 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
        >
          {loading ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Globe className="w-3.5 h-3.5" />
          )}
          <span>एकीकृत कानुन विश्लेषण र वेब जाँच</span>
        </button>
      </div>

      {!isKeyValid && (
        <div className="rounded-xl bg-white border border-purple-200 p-2.5 flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 font-bold text-purple-900">
            <KeyRound className="w-3.5 h-3.5 text-purple-600 shrink-0" />
            <span>AI विश्लेषणको लागि आफ्नो Gemini Key:</span>
          </span>
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <input
              type={showKey ? 'text' : 'password'}
              value={userApiKey}
              onChange={e => setUserApiKey(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void checkApiKey().then(ok => {
                    if (ok) setError('');
                  });
                }
              }}
              placeholder="AIza... वा AQ...."
              className="w-full pl-2.5 pr-7 py-1 rounded-lg border border-slate-300 text-xs font-mono focus:outline-none focus:border-purple-500"
            />
            <button
              type="button"
              onClick={() => setShowKey(v => !v)}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Key देखाउनुहोस्"
            >
              {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
          <button
            type="button"
            disabled={keyStatus === 'checking' || !userApiKey.trim()}
            onClick={() =>
              void checkApiKey().then(ok => {
                if (ok) setError('');
              })
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            <span>{keyStatus === 'checking' ? '...' : 'Check'}</span>
          </button>
          {keyStatus === 'invalid' && keyMessage && (
            <span className="text-[11px] text-rose-700 font-semibold">{keyMessage}</span>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-900 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && (
        <div className="py-6 text-center space-y-2">
          <RefreshCw className="w-6 h-6 animate-spin text-purple-600 mx-auto" />
          <div className="text-xs font-semibold text-slate-700">
            फोल्डर ११ का सम्पूर्ण PDF र बाह्य कानुनी स्रोतहरूको विश्लेषण गरिँदैछ...
          </div>
        </div>
      )}

      {researchResult && !loading && (
        <div className="space-y-3 text-xs sm:text-sm">
          <div className="rounded-xl bg-white border border-purple-200 p-3.5 space-y-2">
            <div className="font-bold text-purple-950 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-purple-700" />
              <span>कानुनी समन्वय तथा एकरूपता सारांश:</span>
            </div>
            <p className="text-slate-800 leading-relaxed whitespace-pre-line">
              {researchResult.summary}
            </p>
          </div>

          {researchResult.missingLaws && researchResult.missingLaws.length > 0 && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 space-y-1.5">
              <div className="font-bold text-amber-950">थप्नुपर्ने आवश्यक कानुनहरू (Missing Laws):</div>
              <ul className="list-disc pl-5 space-y-1 text-slate-800">
                {researchResult.missingLaws.map((law, idx) => (
                  <li key={idx}>{law}</li>
                ))}
              </ul>
            </div>
          )}

          {researchResult.harmonyTips && researchResult.harmonyTips.length > 0 && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 space-y-1.5">
              <div className="font-bold text-emerald-950">कानुन नबाझिने गरी कार्यान्वयन गर्ने प्रक्रिया:</div>
              <ul className="list-disc pl-5 space-y-1 text-slate-800">
                {researchResult.harmonyTips.map((tip, idx) => (
                  <li key={idx}>{tip}</li>
                ))}
              </ul>
            </div>
          )}

          {researchResult.groundingSources && researchResult.groundingSources.length > 0 && (
            <div className="pt-2 border-t border-purple-100 space-y-1.5">
              <div className="text-xs font-bold text-slate-700">प्रमाणित वेब स्रोतहरू (Google Search Grounding):</div>
              <div className="flex flex-wrap gap-2">
                {researchResult.groundingSources.map((src, idx) => (
                  <a
                    key={`${src.uri}_${idx}`}
                    href={src.uri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-purple-50 border border-purple-200 text-purple-900 text-xs font-semibold"
                  >
                    <span className="truncate max-w-[220px]">{src.title}</span>
                    <ExternalLink className="w-3 h-3 shrink-0 text-purple-700" />
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
