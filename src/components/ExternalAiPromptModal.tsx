import React, { useState, useMemo } from 'react';
import {
  X,
  Sparkles,
  Copy,
  Check,
  ExternalLink,
  Upload,
  CheckCircle2,
  AlertCircle,
  FileJson,
  GitCompare,
  FileText,
  RefreshCw,
  ListTree,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  ApprovedRepoDocumentEntry,
  ExternalAiModalTarget,
  LegalRow,
  StoredDafaSummaryRecord,
} from '../types';
import { FontSizeScope } from '../context/FontSizeContext';
import { FontSizeControls } from './FontSizeControls';
import { safeFetchJson } from '../utils/safeFetchJson';
import { toDevaDigits } from '../utils/summaryCoverage';

type PromptPreset = 'ten_col' | 'amendment_diff' | 'summary_ne' | 'subclause_summary';

interface ExternalAiPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  target: ExternalAiModalTarget | null;
  currentUser: User | null;
  onRowsSaved: (
    pdfPath: string,
    rows: LegalRow[],
    updatedEntry?: ApprovedRepoDocumentEntry,
    savedDafas?: StoredDafaSummaryRecord[]
  ) => void;
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    return fenceMatch[1].trim();
  }
  return trimmed;
}

export const ExternalAiPromptModal: React.FC<ExternalAiPromptModalProps> = ({
  isOpen,
  onClose,
  target,
  currentUser,
  onRowsSaved,
}) => {
  const [activeTab, setActiveTab] = useState<'prompt' | 'import_json'>('prompt');
  const [preset, setPreset] = useState<PromptPreset>('ten_col');
  const [includeSubclauseSummaryInJson, setIncludeSubclauseSummaryInJson] = useState<boolean>(true);
  const [showAutoPromptInImportTab, setShowAutoPromptInImportTab] = useState<boolean>(false);
  const [copiedImportPrompt, setCopiedImportPrompt] = useState<boolean>(false);
  const [extraNote, setExtraNote] = useState('');
  const [copied, setCopied] = useState(false);

  const [jsonInput, setJsonInput] = useState('');
  const [importMode, setImportMode] = useState<'replace' | 'append'>('replace');
  const [savingRows, setSavingRows] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const buildJsonWithSubclausePrompt = (
    docLabel: string,
    folderLine: string,
    sourceLine: string,
    extraLine: string,
    withSummaries: boolean
  ) => {
    const summaryFields = withSummaries
      ? `,
    "summary_ne": "यस दफा/धाराको मूल व्यवस्था र मुख्य निष्कर्षको सरल नेपाली सारांश",
    "updafa_summary": "यस दफामा रहेका उपदफाहरूको समग्र सार (छुट्टै उपदफा नभए एकल व्यवस्था भनी उल्लेख गर्नुहोस्)",
    "updafa_items": [
      {
        "label": "उपदफा (१)",
        "summaryNepali": "पहिलो उपदफाको स्पष्ट नेपाली सारांश",
        "obligations": ["मुख्य दायित्व वा हदम्याद"]
      }
    ],
    "key_obligations": ["मुख्य दायित्व, समयसीमा वा दण्ड/सजाय"]`
      : '';
    const summaryRules = withSummaries
      ? `
४. प्रत्येक object को "summary_ne" मा दफाको मूल व्यवस्था, "updafa_summary" मा उपदफाहरूको समग्र सार र "updafa_items" मा प्रत्येक **उपदफा (१), (२), (३)...** तथा **खण्ड (क), (ख)...** को छुट्टाछुट्टै नेपाली सारांश अनिवार्य समावेश गर्नुहोस्।
५. "key_obligations" मा मुख्य कर्तव्य, हदम्याद वा दण्ड/सजाय बुँदागत राख्नुहोस्।
६. Output केवल valid JSON Array (\`\`\`json ... \`\`\`) मा दिनुहोस् ताकि पोर्टल र Turso मा सिधै Import गर्न सकियोस्।`
      : `
४. Output केवल valid JSON Array (\`\`\`json ... \`\`\`) मा दिनुहोस् ताकि पोर्टलमा सिधै Import गर्न सकियोस्।`;

    return `मलाई “${docLabel}” PDF दस्तावेजबाट सम्पूर्ण धारा/दफा/नियम र अनुसूचीहरूको विवरण शुद्ध नेपाली देवनागरी (Devanagari) मा निकाली निम्न JSON Array ढाँचामा मात्र उत्तर दिनुहोस् (कुनै अतिरिक्त व्याख्या नलेख्नुहोस्):

${folderLine}
${sourceLine}

महत्वपूर्ण निर्देशन: कागजातको शुरुदेखि अन्त्यसम्मका **सबै** दफा, धारा र अनुसूचीहरू समावेश गर्नुहोस्। बीचमा कुनै पनि खण्ड वा दफा अधुरो नछोड्नुहोस् (यदि लामो छ भने सबै दफाहरू क्रमबद्ध रूपमा पूरा नभएसम्म लेख्नुहोस्)।

आवश्यक JSON कुञ्जीहरू (प्रत्येक धारा/दफा वा अनुसूचीको लागि १ object):
[
  {
    "section_id": "दफा वा धारा नम्बर (जस्तै: १., २., अनुसूचीमा खाली राख्नुहोस्)",
    "title_name": "दफा वा धाराको शीर्षक (नेपालीमा)",
    "title_page": "पुस्तक/PDF पृष्ठ संख्या (देवनागरी अंकमा, जस्तै: १)",
    "anusuchi_id": "अनुसूची भए मात्र जस्तै: अनुसूची-१, नत्र खाली \"\"",
    "anusuchi_title": "अनुसूचीको शीर्षक (नभए खाली \"\")",
    "anusuchi_print_page": "अनुसूची पृष्ठ संख्या (नभए खाली \"\")",
    "type": "दफा वा धारा वा नियम वा निर्देशिका वा अनुसूची वा संशोधन"${summaryFields}
  }
]

नियमहरू:
१. सबै शीर्षक र अंक सम्भव भएसम्म नेपाली देवनागरीमा (०-९) राख्नुहोस्।
२. हरेक अनुसूचीलाई छुट्टै object बनाउनुहोस् र type मा "अनुसूची" लेख्नुहोस्।
३. बीचमा कुनै पनि दफा नछोडी सम्पूर्ण सूची पूरा दिनुहोस्।${summaryRules}${extraLine}`;
  };

  const autoJsonImportPrompt = useMemo(() => {
    if (!target) return '';
    const docLabel = target.pdfName || 'नेपाली कानुनी PDF दस्तावेज';
    const folderLine = target.folderName ? `लक्षित फोल्डर: ${target.folderName}` : '';
    const sourceLine = target.sourceUrl ? `स्रोत लिंक: ${target.sourceUrl}` : '';
    const extraLine = extraNote.trim() ? `\nविशेष निर्देशन: ${extraNote.trim()}` : '';
    return buildJsonWithSubclausePrompt(docLabel, folderLine, sourceLine, extraLine, true);
  }, [target, extraNote]);

  const generatedPrompt = useMemo(() => {
    if (!target) return '';
    const docLabel = target.pdfName || 'नेपाली कानुनी PDF दस्तावेज';
    const folderLine = target.folderName ? `लक्षित फोल्डर: ${target.folderName}` : '';
    const sourceLine = target.sourceUrl ? `स्रोत लिंक: ${target.sourceUrl}` : '';
    const extraLine = extraNote.trim() ? `\nविशेष निर्देशन: ${extraNote.trim()}` : '';

    if (preset === 'ten_col') {
      return buildJsonWithSubclausePrompt(
        docLabel,
        folderLine,
        sourceLine,
        extraLine,
        includeSubclauseSummaryInJson
      );
    }

    if (preset === 'amendment_diff') {
      return `“${docLabel}” दस्तावेजको विश्लेषण गरी अघिल्लो मूल ऐन/नियम वा संस्करणको तुलनामा यसमा के-के मुख्य परिवर्तन, संशोधन, थप र खारेजी भएका छन् — सो को स्पष्ट तुलनात्मक तालिका नेपालीमा तयार पार्नुहोस्।

${folderLine}
${sourceLine}

कृपया निम्न बुँदाहरू समेट्नुहोस्:
१. थपिएका नयाँ दफा/नियम/अनुसूचीहरू
२. संशोधन वा परिमार्जन भएका दफाहरू (पहिलेको व्यवस्था बनाम नयाँ व्यवस्था)
३. खारेज वा हटाइएका व्यवस्थाहरू
४. मालपोत, नापी, जग्गा प्रशासन वा सेवाग्राहीमा पर्ने प्रत्यक्ष व्यवहारिक असर
५. यो संशोधन लागू हुने मिति र संक्रमणकालीन व्यवस्था${extraLine}`;
    }

    if (preset === 'subclause_summary') {
      return `मलाई “${docLabel}” कानुनी दस्तावेजको **प्रत्येक दफा/धारा/नियम र तिनका सबै उपदफा (१), (२), (३)... दुवैको** विस्तृत नेपाली सारांश (खण्ड (क), (ख), (ग)..., परन्तुक तथा हदम्याद र दण्ड/सजाय सहित) तयार पारिदिनुहोस्।

${folderLine}
${sourceLine}

प्रस्तुति ढाँचा (प्रत्येक दफा/धाराको लागि अनिवार्य रूपमा यो ढाँचा पालना गर्नुहोस्):
- **दफा/धारा नं. र शीर्षक [पृष्ठ नं.]**:
  - **दफाको मूल व्यवस्था:** (मुख्य सारांश)
  - **उपदफा (१):** ...
  - **उपदफा (२):** ... (दस्तावेजमा भएका सबै उपदफा र खण्ड (क), (ख)... क्रमशः नछुटाई लेख्नुहोस्)
  - **परन्तुक / स्पष्टीकरण:** (भएमा अनिवार्य उल्लेख गर्नुहोस्)
  - **हदम्याद / दण्ड / शुल्क र जिम्मेवार निकाय:** (भएमा स्पष्ट खुलाउनुहोस्)

नियम:
१. दफा र उपदफा दुवैको स्पष्ट सारांश दिनुहोस्; कुनै पनि उपदफा वा खण्ड नछोड्नुहोस्।
२. सबै दफा, उपदफा र पृष्ठ संख्या नेपाली देवनागरी (०-९) र सरल नेपाली कानुनी भाषामा लेख्नुहोस्।${extraLine}`;
    }

    return `“${docLabel}” कानुनी दस्तावेजको दफा र उपदफा दुवै समेटिएको विस्तृत र सरल नेपाली सारांश तयार पार्नुहोस्।

${folderLine}
${sourceLine}

निम्न खण्डहरू समावेश गर्नुहोस्:
१. दस्तावेजको मूल उद्देश्य र लागू हुने क्षेत्र
२. मुख्य बुँदाहरू (८ देखि १२ बुँदामा)
३. प्रत्येक महत्वपूर्ण दफा/धारा/नियम र तिनका सबै उपदफा (१), (२), (३)... सहितको व्याख्या
४. कार्यालय प्रमुख, कर्मचारी वा नागरिकले पालना गर्नुपर्ने समयसीमा र अनिवार्य कर्तव्यहरू
५. अनुसूचीहरूको संक्षिप्त विवरण${extraLine}`;
  }, [target, preset, extraNote, includeSubclauseSummaryInJson]);

  const parsedJsonPreview = useMemo(() => {
    const clean = stripJsonCodeFences(jsonInput);
    if (!clean) {
      return { valid: false, rows: [] as Array<Partial<LegalRow>>, summaryCount: 0, updafaCount: 0, error: '' };
    }
    try {
      const parsed = JSON.parse(clean);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.legalRows)
        ? parsed.legalRows
        : Array.isArray(parsed?.rows)
        ? parsed.rows
        : null;
      if (!arr || arr.length === 0) {
        return {
          valid: false,
          rows: [],
          summaryCount: 0,
          updafaCount: 0,
          error: 'JSON Array भित्र कम्तीमा १ दफा वा अनुसूची रेकर्ड हुनुपर्छ।',
        };
      }
      const summaryCount = arr.filter(
        (r: any) =>
          String(r?.summary_ne || r?.summaryNepali || r?.summary || '').trim().length >= 8
      ).length;
      const updafaCount = arr.filter(
        (r: any) =>
          String(r?.updafa_summary || r?.updafaSummary || '').trim().length >= 8 ||
          (Array.isArray(r?.updafa_items || r?.updafaItems) && (r?.updafa_items || r?.updafaItems).length > 0)
      ).length;
      return {
        valid: true,
        rows: arr as Array<Partial<LegalRow>>,
        summaryCount,
        updafaCount,
        error: '',
      };
    } catch {
      return {
        valid: false,
        rows: [],
        summaryCount: 0,
        updafaCount: 0,
        error: 'अमान्य JSON ढाँचा। बाह्य AI ले दिएको पूरा [...] JSON Array पेस्ट गर्नुहोस्।',
      };
    }
  }, [jsonInput]);

  if (!isOpen || !target) return null;

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSaveImportedRows = async () => {
    if (!currentUser) {
      setSaveMessage({ type: 'err', text: 'डेटा सेभ गर्न Owner वा Admin लगइन आवश्यक छ।' });
      return;
    }
    if (!target.pdfPath || !target.folderId || !target.folderName) {
      setSaveMessage({
        type: 'err',
        text: '१०-स्तम्भ डेटा सेभ गर्न यो PDF पहिले रिपो/फोल्डरमा “रिपोमा तान्नुहोस्” वा “पोर्टलमा सिंक” गरिएको हुनुपर्छ।',
      });
      return;
    }
    if (!parsedJsonPreview.valid || parsedJsonPreview.rows.length === 0) {
      setSaveMessage({
        type: 'err',
        text: parsedJsonPreview.error || 'कृपया वैध JSON पेस्ट गर्नुहोस्।',
      });
      return;
    }

    setSavingRows(true);
    setSaveMessage(null);
    try {
      const idToken = await currentUser.getIdToken();
      const { ok, data } = await safeFetchJson('/api/repo-pdfs/save-rows', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          pdfPath: target.pdfPath,
          pdfName: target.pdfName,
          folderId: target.folderId,
          folderName: target.folderName,
          subfolderName: target.subfolderName || '',
          mode: importMode,
          rows: parsedJsonPreview.rows,
        }),
      });

      if (!ok || !data?.success) {
        setSaveMessage({ type: 'err', text: data?.error || 'डेटा सेभ गर्न सकिएन।' });
        return;
      }

      onRowsSaved(
        target.pdfPath,
        data.pdfRows as LegalRow[],
        data.updatedEntry as ApprovedRepoDocumentEntry | undefined,
        Array.isArray(data.savedDafas) ? (data.savedDafas as StoredDafaSummaryRecord[]) : undefined
      );
      setSaveMessage({
        type: 'ok',
        text: data.messageNe || '१०-स्तम्भ डेटा सफलतापूर्वक पोर्टलमा सेभ गरियो!',
      });
    } catch (err: any) {
      setSaveMessage({ type: 'err', text: err?.message || 'डेटा सेभ गर्दा त्रुटि भयो।' });
    } finally {
      setSavingRows(false);
    }
  };

  const encodedShortQuery = encodeURIComponent(generatedPrompt.slice(0, 1800));

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <FontSizeScope
        windowId="external-ai-prompt-modal"
        className="relative bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 text-[11px] font-bold">
              <Sparkles className="w-3.5 h-3.5" />
              <span>बाह्य AI मोडल Prompt स्टुडियो तथा १०-स्तम्भ डेटा आयात</span>
            </div>
            <h3 className="text-base sm:text-lg font-extrabold truncate">{target.pdfName}</h3>
            <div className="text-[11px] text-slate-300 flex flex-wrap items-center gap-2">
              {target.sourceLabel && <span>स्रोत: {target.sourceLabel}</span>}
              {target.folderName && <span>· फोल्डर: {target.folderName}</span>}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <FontSizeControls variant="dark" />
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Mode Tabs */}
        <div className="px-5 pt-3 bg-slate-50 border-b border-slate-200 flex gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('prompt')}
            className={`px-4 py-2 text-xs font-bold rounded-t-lg border-b-2 transition-colors cursor-pointer ${
              activeTab === 'prompt'
                ? 'border-indigo-600 text-indigo-700 bg-white'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            १. बाह्य AI Prompt तयार गर्नुहोस्
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('import_json')}
            className={`px-4 py-2 text-xs font-bold rounded-t-lg border-b-2 transition-colors cursor-pointer ${
              activeTab === 'import_json'
                ? 'border-emerald-600 text-emerald-700 bg-white'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            २. बाह्य AI को १०-स्तम्भ JSON पोर्टलमा सेभ गर्नुहोस्
          </button>
        </div>

        {/* Content Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950 space-y-1">
            <div className="font-bold flex items-center gap-1.5 text-amber-900">
              <span>हरियो टिक (Complete Status) किन देखा पर्दैन?</span>
            </div>
            <p className="text-[11px] text-amber-900/90 leading-relaxed">
              कुनै पनि PDF मा हरियो टिक (✅) देखिन <strong>PDF सारांश + दफा सारांश + उपदफा सारांश</strong> तीनवटै पूरा भई Turso मा सेभ भएको हुनुपर्छ। बाह्य AI बाट सम्पूर्ण दफा र उपदफाको १०-स्तम्भ JSON Array निकालेर <strong>२. बाह्य AI को १०-स्तम्भ JSON पोर्टलमा सेभ गर्नुहोस्</strong> ट्याबमा पेस्ट गरी सेभ गर्नुहोस्।
            </p>
          </div>

          {activeTab === 'prompt' ? (
            <>
              {/* Prompt Type Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => setPreset('ten_col')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    preset === 'ten_col'
                      ? 'border-indigo-500 bg-indigo-50 text-indigo-950 shadow-2xs'
                      : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <FileJson className="w-4 h-4 text-indigo-600" />
                    <span>JSON + दफा/उपदफा सारांश</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    १०-स्तम्भ तालिका र दफा+उपदफा सारांश एउटै JSON मा Import गर्न
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPreset('subclause_summary')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    preset === 'subclause_summary'
                      ? 'border-rose-500 bg-rose-50 text-rose-950 shadow-2xs'
                      : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <ListTree className="w-4 h-4 text-rose-600" />
                    <span>दफा र उपदफा दुवैको सारांश</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    प्रत्येक दफा, उपदफा (१)(२)(३), खण्ड (क)(ख) र परन्तुकको विवरण
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPreset('amendment_diff')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    preset === 'amendment_diff'
                      ? 'border-amber-500 bg-amber-50 text-amber-950 shadow-2xs'
                      : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <GitCompare className="w-4 h-4 text-amber-600" />
                    <span>संशोधन तुलना निकाल्न</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    के-के दफा थपिए, झिकिए वा संशोधन भए तुलना गर्न
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPreset('summary_ne')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    preset === 'summary_ne'
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-950 shadow-2xs'
                      : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-emerald-600" />
                    <span>पूर्ण कागजात नेपाली सारांश</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    सरल नेपालीमा मुख्य व्यवस्था, दफा/उपदफा र दायित्व निकाल्न
                  </div>
                </button>
              </div>

              {preset === 'ten_col' && (
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-900 bg-indigo-50/70 border border-indigo-200 rounded-lg px-3 py-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSubclauseSummaryInJson}
                    onChange={e => setIncludeSubclauseSummaryInJson(e.target.checked)}
                    className="rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>
                    JSON भित्र प्रत्येक दफा र उपदफा (१), (२)... दुवैको नेपाली सारांश (summary_ne) पनि स्वतः निकाल्ने
                  </span>
                </label>
              )}

              {/* Custom Admin Instruction */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  थप विशेष निर्देशन (ऐच्छिक — जस्तै: “दफा १० देखि २५ सम्म मात्र निकाल”)
                </label>
                <input
                  type="text"
                  value={extraNote}
                  onChange={e => setExtraNote(e.target.value)}
                  placeholder="आवश्यक भए यहाँ थप निर्देशन लेख्नुहोस्..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* Generated Prompt Box */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    तयार Prompt (कपी गरी बाह्य AI मा PDF सहित पेस्ट गर्नुहोस्):
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyPrompt()}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      copied
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 text-white'
                    }`}
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Prompt कपी भयो ✓' : 'Prompt कपी गर्नुहोस्'}</span>
                  </button>
                </div>

                <textarea
                  readOnly
                  value={generatedPrompt}
                  rows={10}
                  className="w-full p-3 rounded-xl border border-slate-300 bg-slate-50 text-xs font-mono text-slate-800 leading-relaxed focus:outline-none"
                />
              </div>

              {/* External AI Quick Launch Buttons */}
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5 space-y-2">
                <div className="text-xs font-bold text-indigo-950">
                  बाह्य AI मोडल सिधै खोल्नुहोस् (क्लिक गर्दा Prompt स्वतः कपी हुनेछ):
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={`https://chatgpt.com/?q=${encodedShortQuery}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => void handleCopyPrompt()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                  >
                    <span>ChatGPT मा खोल्नुहोस्</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href="https://gemini.google.com/app"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => void handleCopyPrompt()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                  >
                    <span>Gemini Web खोल्नुहोस्</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href="https://claude.ai/new"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => void handleCopyPrompt()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
                  >
                    <span>Claude मा खोल्नुहोस्</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href={`https://www.perplexity.ai/search?q=${encodedShortQuery}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => void handleCopyPrompt()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-600 text-white text-xs font-semibold"
                  >
                    <span>Perplexity मा खोल्नुहोस्</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                <p className="text-[11px] text-indigo-900/80">
                  सुझाव: यदि PDF आधिकारिक पोर्टलबाट हो भने, बाह्य AI बाट पाएको JSON उत्तर कपी गरी माथिको{' '}
                  <strong>“२. बाह्य AI को १०-स्तम्भ JSON पोर्टलमा सेभ गर्नुहोस्”</strong> ट्याबमा पेस्ट गर्नुहोस्।
                </p>
              </div>
            </>
          ) : (
            <>
              {/* Target PDF Info */}
              {!target.pdfPath && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-950 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    यो PDF हाल बाह्य/अस्थायी स्रोतमा मात्र छ। १०-स्तम्भ डेटा पोर्टलमा सेभ गर्न पहिले{' '}
                    <strong>“रिपोमा तान्नुहोस्”</strong> वा <strong>“पोर्टलमा सिंक”</strong> बटन थिचेर रिपोमा जोड्नुहोस्।
                  </span>
                </div>
              )}

              {/* Auto-created JSON + उपदफा सारांश Prompt directly inside JSON Import tab */}
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <span>स्वतः तयार Prompt (दफा र उपदफा दुवैको सारांश सहितको JSON बनाउन):</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowAutoPromptInImportTab(v => !v)}
                      className="px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-[11px] font-bold cursor-pointer"
                    >
                      {showAutoPromptInImportTab ? 'Prompt लुकाउनुहोस्' : 'Prompt हेर्नुहोस्'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(autoJsonImportPrompt);
                          setCopiedImportPrompt(true);
                          setTimeout(() => setCopiedImportPrompt(false), 2000);
                        } catch {
                          // ignore clipboard failure
                        }
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        copiedImportPrompt
                          ? 'bg-emerald-600 text-white'
                          : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                      }`}
                    >
                      {copiedImportPrompt ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedImportPrompt ? 'Prompt कपी भयो ✓' : 'Prompt कपी गर्नुहोस्'}</span>
                    </button>
                  </div>
                </div>
                {showAutoPromptInImportTab && (
                  <textarea
                    readOnly
                    value={autoJsonImportPrompt}
                    rows={7}
                    className="w-full p-2.5 rounded-lg border border-indigo-200 bg-white text-[11px] font-mono text-slate-800 leading-relaxed focus:outline-none"
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-bold text-slate-800">
                  लक्षित PDF:{' '}
                  <span className="text-indigo-700">{target.pdfPath || target.pdfName}</span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="importMode"
                      checked={importMode === 'replace'}
                      onChange={() => setImportMode('replace')}
                    />
                    <span>पहिलेका पङ्क्ति प्रतिस्थापन</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="importMode"
                      checked={importMode === 'append'}
                      onChange={() => setImportMode('append')}
                    />
                    <span>थप गर्नुहोस् (Append)</span>
                  </label>
                  <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold cursor-pointer">
                    <Upload className="w-3 h-3" />
                    <span>.json फाइल छान्नुहोस्</span>
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={e => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = ev => {
                          const content = typeof ev.target?.result === 'string' ? ev.target.result : '';
                          if (content.trim()) {
                            setJsonInput(content);
                            setSaveMessage(null);
                          }
                        };
                        reader.readAsText(file, 'utf-8');
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>

              <textarea
                value={jsonInput}
                onChange={e => {
                  setJsonInput(e.target.value);
                  setSaveMessage(null);
                }}
                rows={10}
                placeholder={`यहाँ बाह्य AI ले दिएको JSON Array पेस्ट गर्नुहोस्, जस्तै:\n[\n  {\n    "section_id": "१.",\n    "title_name": "संक्षिप्त नाम र प्रारम्भ",\n    "title_page": "१",\n    "anusuchi_id": "",\n    "anusuchi_title": "",\n    "anusuchi_print_page": "",\n    "type": "दफा",\n    "summary_ne": "मूल सार र उपदफा (१), (२)... सहितको सारांश"\n  }\n]`}
                className="w-full p-3 rounded-xl border border-slate-300 bg-slate-50 text-xs font-mono text-slate-900 focus:outline-none focus:border-emerald-500"
              />

              {/* Validation Feedback */}
              {jsonInput.trim() && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
                    parsedJsonPreview.valid
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  {parsedJsonPreview.valid ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        मान्य JSON! कुल{' '}
                        <strong>{toDevaDigits(parsedJsonPreview.rows.length)}</strong> दफा/अनुसूची पङ्क्ति पहिचान गरियो
                        {parsedJsonPreview.summaryCount > 0
                          ? ` (${toDevaDigits(parsedJsonPreview.summaryCount)} दफा सारांश`
                          : ''}
                        {parsedJsonPreview.updafaCount > 0
                          ? `${parsedJsonPreview.summaryCount > 0 ? ', ' : ' ('}${toDevaDigits(parsedJsonPreview.updafaCount)} उपदफा सारांश`
                          : ''}
                        {(parsedJsonPreview.summaryCount > 0 || parsedJsonPreview.updafaCount > 0) ? ' सहित)' : ''}
                        ।
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>{parsedJsonPreview.error}</span>
                    </>
                  )}
                </div>
              )}

              {saveMessage && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold flex items-center gap-2 ${
                    saveMessage.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  {saveMessage.type === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  )}
                  <span>{saveMessage.text}</span>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={savingRows || !parsedJsonPreview.valid || !target.pdfPath}
                  onClick={() => void handleSaveImportedRows()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-300 text-white font-bold text-xs cursor-pointer"
                >
                  {savingRows ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  <span>{savingRows ? 'सेभ हुँदैछ...' : 'पोर्टल तालिकामा सेभ गर्नुहोस्'}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </FontSizeScope>
    </div>
  );
};
