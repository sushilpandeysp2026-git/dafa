// Specialized text sanitizer & spoken legal summary builder for natural, fluent Nepali TTS & SpeechSynthesis.
// Guarantees:
// 1. Constitution uses "धारा" ("धारा १ मा यस्तो लेखिएको छ...") and other laws use "दफा" ("दफा १ मा यस्तो लेखिएको छ...").
// 2. Numeric 1.1 / १.१ reads as "धारा १" (Constitution) or "दफा १" (other PDFs), never "१ को १" or "ek point ek".
// 3. Trailing dates after PDF filenames (e.g. २०७२-०६-०३, २०८३-०६-२७, २०८१) and ".pdf" are never spoken.
// 4. All saved updafas (updafaSummary + updafaItems + keyObligations) are included cleanly in speech.
// 5. Zero "Sunya", "dot", "dasmalab", or "asterisk" spoken artifacts.

import type { UpdafaSummaryItem } from '../types.js';

const ASCII_TO_DEVA_DIGITS: Record<string, string> = {
  '0': '०',
  '1': '१',
  '2': '२',
  '3': '३',
  '4': '४',
  '5': '५',
  '6': '६',
  '7': '७',
  '8': '८',
  '9': '९',
};

const DEVA_TO_ASCII_DIGITS: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

export function convertAsciiDigitsToDevanagari(text: string): string {
  return String(text || '').replace(/\d/g, d => ASCII_TO_DEVA_DIGITS[d] || d);
}

function convertDevaDigitsToAscii(text: string): string {
  return String(text || '').replace(/[०-९]/g, d => DEVA_TO_ASCII_DIGITS[d] || d);
}

export function isConstitutionDocument(info: {
  pdfName?: string;
  pdfPath?: string;
  folderName?: string;
  recordType?: string;
  textSample?: string;
}): boolean {
  const hay = `${info.pdfName || ''} ${info.pdfPath || ''} ${info.folderName || ''} ${info.recordType || ''} ${info.textSample || ''}`;
  return /संविधान|संबिधान|constitution/i.test(hay);
}

/**
 * Cleans a PDF filename for natural spoken citation:
 * - Removes leading list numbering (e.g. "१.१. ", "१२.८. ", "संगालो-९ - ")
 * - Removes trailing/parenthesized issue/amendment dates (e.g. "(२०७२-०६-०३)", ", २०७५-०५-०१", ", २०८१")
 * - Removes ".pdf" / ".pdf.pdf" extensions
 */
export function cleanPdfTitleForSpeech(rawPdfName: string): string {
  if (!rawPdfName) return '';
  let name = String(rawPdfName).trim();
  // Take filename if a path was passed
  if (name.includes('/')) {
    name = name.split('/').pop() || name;
  }
  name = name.replace(/(?:\.pdf)+$/gi, '').trim();
  // Leading numbering prefixes like "१.१.", "१.४.१.", "१२.८.", "संगालो-१० -"
  name = name.replace(/^[•\*\-\s]*(?:संगालो[-\s]*[०-९\d]+\s*[-–:]\s*|[०-९\d]+(?:\.[०-९\d]+)*\.?\s*)/i, '');
  // Trailing dates with or without parentheses / commas: "(२०७२-०६-०३)", ", २०८३-०६-२७", "२०८३-३-०२", ", २०८१"
  name = name.replace(
    /[\s,]*\(\s*[12०-२][0-9०-९]{3}(?:\s*[-–/]\s*[0-9०-९]{1,2}\s*[-–/]\s*[0-9०-९]{1,2})?\s*\)\s*$/g,
    ''
  );
  name = name.replace(
    /[\s,]*[12०-२][0-9०-९]{3}\s*[-–/]\s*[0-9०-९]{1,2}\s*[-–/]\s*[0-9०-९]{1,2}\s*$/g,
    ''
  );
  name = name.replace(/,\s*[12०-२][0-9०-९]{3}\s*$/g, '');
  name = name.replace(/(?:\.pdf)+$/gi, '').trim();
  return name.replace(/[,\s]+$/, '').trim();
}

/**
 * Strips technical document metadata headers, trailing PDF dates, and citation preambles before speaking.
 */
export function stripPreambleForSpeech(rawText: string): string {
  if (!rawText) return '';
  let cleaned = String(rawText).trim();

  // If text contains multiple lines where line 0 is a raw portal citation header (has .pdf, (पृ., etc.)
  const lines = cleaned.split(/\r?\n+/).map(l => l.trim()).filter(Boolean);
  if (lines.length > 1) {
    const firstLine = lines[0];
    if (
      /\.pdf\b|\(पृ[\\.०]*\s*[०-९\d]+|\(पृष्ठ|^\s*[•\*\-]{1,}\s*[०-९\d]+(?:\.[०-९\d]+)*/i.test(
        firstLine
      )
    ) {
      lines.shift();
      cleaned = lines.join('\n\n');
    }
  }

  // Strip single-line raw portal metadata preambles only up to the filename/page citation, keeping धारा/दफा content:
  // e.g. "•• १.१. नेपालको संविधान (२०७२-०६-०३).pdf (पृ. ३) — धारा १ मा यस्तो लेखिएको छ" -> "धारा १ मा यस्तो लेखिएको छ"
  cleaned = cleaned.replace(
    /^[•\s\*\-]*[०-९\d]+(?:\.[०-९\d]+)*\.?\s*[^:\n]*?\.pdf(?:\s*\*\*)?(?:\s*\([^)]*\))?(?:\s*(?:\(पृ[\\.०]*\s*[०-९\d]+\)|पृष्ठ\s*[०-९\d]+))?\s*(?:[-–—:]\s*)?/gi,
    ''
  );
  cleaned = cleaned.replace(
    /^[•\s\*\-]*[^:\n]*?\.pdf(?:\s*\*\*)?(?:\s*\([^)]*\))?(?:\s*(?:\(पृ[\\.०]*\s*[०-९\d]+\)|पृष्ठ\s*[०-९\d]+))?\s*(?:[-–—:]\s*)?/gi,
    ''
  );

  // Strip ONLY raw markdown/citation tag prefixes like "- धारा १: - १. संविधान मूल कानुन:" (NOT natural "धारा १ मा यस्तो लेखिएको छ")
  cleaned = cleaned.replace(
    /^(?:[-–—]+\s*)?(?:धारा|दफा)\s*[०-९\d]+[क-ह]?\s*[:\-–—]\s*(?:[-–—]+\s*)?(?:[०-९\d]+\.\s*)?[^:\n]{1,40}[:\-–—]\s*/gi,
    ''
  );

  // Strip dates attached directly to PDF names / before .pdf (with or without parentheses/commas)
  cleaned = cleaned.replace(
    /[\s,]*\(\s*[12०-२][0-9०-९]{3}(?:\s*[-–/]\s*[0-9०-९]{1,2}\s*[-–/]\s*[0-9०-९]{1,2})?\s*\)(?=\s*(?:\.pdf|\*\*|\(|$|\s))/gi,
    ' '
  );
  cleaned = cleaned.replace(
    /(?:,\s*|\s+)[12०-२][0-9०-९]{3}\s*[-–/]\s*[0-9०-९]{1,2}\s*[-–/]\s*[0-9०-९]{1,2}(?=\s*(?:\.pdf|\*\*|\(|[,।]|$))/gi,
    ' '
  );
  cleaned = cleaned.replace(
    /,\s*[12०-२][0-9०-९]{3}(?=\s*\.pdf)/gi,
    ''
  );

  // Strip page citations like (पृ. ३) or (पृष्ठ ३)
  cleaned = cleaned.replace(/\(\s*पृ[\\.०]*\s*[०-९\d]+\s*\)/gi, ' ');
  cleaned = cleaned.replace(/\(\s*पृष्ठ\s*[०-९\d]+\s*\)/gi, ' ');

  // Strip remaining .pdf extension mentions in speech
  cleaned = cleaned.replace(/(?:\.pdf)+\b/gi, ' ');

  return cleaned.trim();
}

/**
 * Cleans any text into crystal-clear, fluent spoken Nepali.
 * Guarantees ZERO "Sunya", "dot", "dasmalab", or "asterisk" pronunciations,
 * no PDF trailing dates, and proper धारा (Constitution) vs दफा (other laws) wording.
 */
export function cleanSpokenNepali(
  rawText: string,
  options?: { isConstitution?: boolean }
): string {
  if (!rawText) return '';

  const inferredConstitution =
    typeof options?.isConstitution === 'boolean'
      ? options.isConstitution
      : /संविधान|संबिधान|constitution/i.test(rawText) &&
        !/\b(?:मालपोत|नापजाँच|भूउपयोग|वन ऐन|मुलुकी|अध्यादेश|नियमावली|निर्देशिका|कार्यविधि)\b/.test(rawText);

  const unitLabel = inferredConstitution ? 'धारा' : 'दफा';
  const subUnitLabel = inferredConstitution ? 'उपधारा' : 'उपदफा';

  let text = stripPreambleForSpeech(String(rawText));

  // 1. Remove raw URLs, HTML tags, and code blocks completely
  text = text.replace(/https?:\/\/\S+/gi, ' ');
  text = text.replace(/```[\s\S]*?```/g, ' ');
  text = text.replace(/`[^`]+`/g, ' ');
  text = text.replace(/<[^>]+>/g, ' ');

  // 2. Unpack markdown links [text](url) -> text
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

  // 3. Remove markdown headers (#, ##, etc.) and blockquotes (>)
  text = text.replace(/^\s*#{1,6}\s+/gm, '');
  text = text.replace(/^\s*>\s+/gm, '');

  // 4. Strip table lines and borders
  text = text.replace(/\|/g, ', ');
  text = text.replace(/[-]{3,}/g, ' ');
  text = text.replace(/[=]{3,}/g, ' ');

  // 5. Scrub standalone literal spoken artifact words if present in text
  text = text.replace(/\b(asterisk|asterisks|bullet|bullet\s*point|dot\s+dot)\b/gi, ' ');
  text = text.replace(/(^|[\s,।])(?:एस्टेरिक|एस्टेरिक्स|बुलेट)(?=$|[\s,।])/gi, ' ');

  // 6. Remove Devanagari abbreviation sign (॰ U+0970) and parenthesized/standalone zero markers like (०) or ०.
  text = text.replace(/॰/g, ' ');
  text = text.replace(/\(\s*[०0]\s*\)/g, ' ');
  text = text.replace(/^\s*[०0]\s*[.)\-:]\s+/gm, ' ');

  // 7. Strip any PDF title-attached dates ("ऐन २०५९, २०८१-१२-०३" or "निर्देशिका २०८३-३-०२") and format remaining body dates cleanly
  text = text.replace(
    /((?:संविधान|संबिधान|ऐन|नियमहरू|नियमावली|निर्देशिका|कार्यविधि|अध्यादेश|आदेश|मापदण्ड|संगालो|संहिता)[^,\n।]{0,45}?)[,\s]+\(?[12०-२][0-9०-९]{3}\s*[-–/]\s*[0-9०-९]{1,2}\s*[-–/]\s*[0-9०-९]{1,2}\)?/gi,
    '$1'
  );
  text = text.replace(
    /([12०-२][0-9०-९]{3})[-–]([01०१][0-9०-९])[-–]([0-3०-३][0-9०-९])/g,
    '$1, $2, $3'
  );

  // Expand subclauses naturally using उपधारा (Constitution) vs उपदफा (other laws)
  text = text.replace(
    /(?:धारा|दफा)\s*([०-९\d]+[क-ह]?)\s*\(\s*([क-हa-z०-९\d]+)\s*\)/gi,
    `${unitLabel} $1 ${subUnitLabel} $2`
  );
  text = text.replace(/([०-९\d]+)\s*\(\s*([क-हa-z०-९\d]+)\s*\)/gi, `$1 ${subUnitLabel} $2`);
  text = text.replace(
    /(^|[\s,।])(?:उपदफा|उपधारा)\s*\(\s*([क-हa-z०-९\d]+)\s*\)/gi,
    `$1${subUnitLabel} $2`
  );
  if (inferredConstitution) {
    text = text.replace(/(^|[\s,।])उपदफा(?=\s|[०-९\d(]|$)/gi, '$1उपधारा');
  }
  text = text.replace(/(^|[\s,।])खण्ड\s*\(\s*([क-हa-z०-९\d]+)\s*\)/gi, '$1खण्ड $2');
  text = text.replace(/(^|[\n।])\s*\(\s*([०-९\dक-ह]+)\s*\)\s*/g, `$1${subUnitLabel} $2, `);

  // 8. Handle section numbers like "1.1" / "१.१" -> "धारा १" (Constitution) or "दफा १" (other PDFs)
  // NEVER pronounce "point", "ek point ek", "१ को १", or "dasmalab".
  text = text.replace(/([०-९\d]+)\.[0०]+(?![०-९\d])/g, '$1');
  text = text.replace(
    new RegExp(
      `(?:${unitLabel}\\s+|(?:धारा|दफा)\\s+)?([०-९\\d]+)\\s*(?:\\.|\\bpoint\\b|पोइन्ट|पोईन्ट|दशमलव|डट)\\s*[1१](?![०-९\\d.])`,
      'gi'
    ),
    `${unitLabel} $1`
  );
  text = text.replace(
    /([०-९\d]+)\s*(?:\.|\bpoint\b|पोइन्ट|पोईन्ट|दशमलव|डट)\s*([०-९\d]+)\s*(?:\.|\bpoint\b|पोइन्ट|पोईन्ट|दशमलव|डट)\s*([०-९\d]+)/gi,
    `${unitLabel} $1 ${subUnitLabel} $2 खण्ड $3`
  );
  text = text.replace(
    /(?:(?:धारा|दफा)\s+)?([०-९\d]+)\s*(?:\.|\bpoint\b|पोइन्ट|पोईन्ट|दशमलव|डट)\s*([०-९\d]+)/gi,
    `${unitLabel} $1 ${subUnitLabel} $2`
  );
  text = text.replace(
    /((?:एक|दुई|तीन|चार|पाँच|छ|सात|आठ|नौ|दश))\s*(?:\.|\bpoint\b|पोइन्ट|पोईन्ट|दशमलव|डट)\s*(?:एक)(?=$|[\s,।])/gi,
    `${unitLabel} $1`
  );
  text = text.replace(
    /((?:एक|दुई|तीन|चार|पाँच|छ|सात|आठ|नौ|दश))\s*(?:\.|\bpoint\b|पोइन्ट|पोईन्ट|दशमलव|डट)\s*((?:दुई|तीन|चार|पाँच|छ|सात|आठ|नौ|दश))/gi,
    `${unitLabel} $1 ${subUnitLabel} $2`
  );
  text = text.replace(/(?:^|[\s,।])(?:पोइन्ट|पोईन्ट|दशमलव|डट)\s*([०-९\d]+)/gi, ' $1');
  text = text.replace(/([०-९\d]+)\s*(?:पोइन्ट|पोईन्ट|दशमलव|डट)(?=$|[\s,।])/gi, '$1 ');
  text = text.replace(/\b(point|points|dot|dots)\b/gi, ' ');
  text = text.replace(/(^|[\s,।])(?:पोइन्ट|पोईन्ट|दशमलव|डट)(?=$|[\s,।])/gi, ' ');

  // Prevent accidental duplicate "धारा धारा" or "दफा दफा"
  text = text.replace(/(धारा)\s+\1\b/gi, '$1');
  text = text.replace(/(दफा)\s+\1\b/gi, '$1');

  // 9. Expand Nepali abbreviations using Unicode-safe boundary matching
  const PRE = '(^|[\\s,।(\\[\\"\'“‘])';
  text = text.replace(new RegExp(`${PRE}पृ[\\.०]*\\s*(\\d+|[०-९]+)`, 'gi'), '$1पृष्ठ $2');
  text = text.replace(new RegExp(`${PRE}पृ[\\.०]+(?=$|[\\s,।)\\]])`, 'gi'), '$1पृष्ठ ');
  text = text.replace(new RegExp(`${PRE}नं[\\.०]*\\s*(\\d+|[०-९]+)`, 'gi'), '$1नम्बर $2');
  text = text.replace(new RegExp(`${PRE}नं[\\.०]+(?=$|[\\s,।)\\]])`, 'gi'), '$1नम्बर ');
  text = text.replace(new RegExp(`${PRE}क्र[\\.०]*\\s*सं[\\.०]+`, 'gi'), '$1क्रम सङ्ख्या ');
  text = text.replace(new RegExp(`${PRE}द[\\.०]+\\s*(\\d+|[०-९]+)`, 'gi'), `$1${unitLabel} $2`);
  text = text.replace(new RegExp(`${PRE}दफा[\\.०]+`, 'gi'), `$1${unitLabel} `);
  text = text.replace(new RegExp(`${PRE}धारा[\\.०]+`, 'gi'), '$1धारा ');
  text = text.replace(new RegExp(`${PRE}ऐ[\\.०]+`, 'gi'), '$1ऐन ');
  text = text.replace(new RegExp(`${PRE}वि[\\.०]*\\s*सं[\\.०]*`, 'gi'), '$1विक्रम संवत् ');
  text = text.replace(new RegExp(`${PRE}ई[\\.०]*\\s*सं[\\.०]*`, 'gi'), '$1इस्वी संवत् ');
  text = text.replace(new RegExp(`${PRE}आ[\\.०]*\\s*व[\\.०]*`, 'gi'), '$1आर्थिक वर्ष ');
  text = text.replace(new RegExp(`${PRE}ने[\\.०]*\\s*का[\\.०]*\\s*प[\\.०]*`, 'gi'), '$1नेपाल कानुन पत्रिका ');
  text = text.replace(new RegExp(`${PRE}प्रा[\\.०]*\\s*लि[\\.०]*`, 'gi'), '$1प्राइभेट लिमिटेड ');
  text = text.replace(new RegExp(`${PRE}मु[\\.०]*\\s*नं[\\.०]*`, 'gi'), '$1मुद्दा नम्बर ');
  text = text.replace(new RegExp(`${PRE}फै[\\.०]*\\s*नं[\\.०]*`, 'gi'), '$1फैसला नम्बर ');
  text = text.replace(new RegExp(`${PRE}अनु[\\.०]+`, 'gi'), '$1अनुसूची ');
  text = text.replace(new RegExp(`${PRE}न[\\.०]*\\s*पा[\\.०]+`, 'gi'), '$1नगरपालिका ');
  text = text.replace(new RegExp(`${PRE}गा[\\.०]*\\s*पा[\\.०]+`, 'gi'), '$1गाउँपालिका ');
  text = text.replace(new RegExp(`${PRE}जि[\\.०]+`, 'gi'), '$1जिल्ला ');
  text = text.replace(new RegExp(`${PRE}(?:रू|रु)[\\.०]+`, 'gi'), '$1रुपैयाँ ');
  text = text.replace(new RegExp(`${PRE}प्रा[\\.०]+`, 'gi'), '$1प्रावधान ');
  text = text.replace(new RegExp(`${PRE}सं[\\.०]+`, 'gi'), '$1संवत् ');

  // Remove any leftover Devanagari word-ending laaghab zero like "का०प०" or "मा०वि०"
  text = text.replace(/([\u0900-\u0963\u0970-\u097F])०(?=$|[\s,।)0-9०-९])/g, '$1 ');

  // 10. Common English tech/legal terms into natural fluent Devanagari
  text = text.replace(/\bPDF\b|\bpdf\b|\bPdf\b/gi, ' ');
  text = text.replace(/\bSection\b|\bSec\b/gi, unitLabel);
  text = text.replace(/\bArticle\b|\bArt\b/gi, 'धारा');
  text = text.replace(/\bFolder\b/gi, 'फोल्डर');
  text = text.replace(/\bTab\b/gi, 'ट्याब');
  text = text.replace(/\bPage\b|\bpg\b/gi, 'पृष्ठ');
  text = text.replace(/\bAct\b/gi, 'ऐन');
  text = text.replace(/\bRule\b|\bRules\b/gi, 'नियमावली');
  text = text.replace(/\bConstitution\b/gi, 'संविधान');
  text = text.replace(/\bMuluki\b/gi, 'मुलुकी');
  text = text.replace(/\bDirective\b|\bDirectives\b/gi, 'निर्देशिका');
  text = text.replace(/\bOnline\b/gi, 'अनलाइन');
  text = text.replace(/\bAI\b|\bAi\b/g, 'एआई');
  text = text.replace(/\bAPI\b|\bApi\b/g, 'एपीआई');
  text = text.replace(/\bSearch\b/gi, 'खोज');
  text = text.replace(/\bPortal\b/gi, 'पोर्टल');
  text = text.replace(/\bStatus\b/gi, 'अवस्था');
  text = text.replace(/\bSchedule\b/gi, 'अनुसूची');
  text = text.replace(/\bNo\.\s*|\bno\.\s*|\bnumber\b/gi, 'नम्बर ');
  text = text.replace(/\bTotal\b/gi, 'जम्मा');
  text = text.replace(/\bDocument\b|\bDocuments\b/gi, 'दस्तावेज');
  text = text.replace(/\bFiles?\b/gi, 'फाइल');
  text = text.replace(/\bMalpot\b/gi, 'मालपोत');
  text = text.replace(/\bNapi\b/gi, 'नापी');
  text = text.replace(/\bPurja\b/gi, 'पुर्जा');
  text = text.replace(/\bLand\b/gi, 'भूमि');
  text = text.replace(/\bCommission\b/gi, 'आयोग');
  text = text.replace(/\bCourt\b/gi, 'अदालत');
  text = text.replace(/\bNotice\b/gi, 'सूचना');
  text = text.replace(/\bGazette\b/gi, 'राजपत्र');
  text = text.replace(/\bSummary\b/gi, 'सारांश');
  text = text.replace(/\bClose\b/gi, 'बन्द');
  text = text.replace(/\bOpen\b/gi, 'खोल्नुहोस्');
  text = text.replace(/\bView\b/gi, 'हेर्नुहोस्');
  text = text.replace(/\bRead\b/gi, 'पढ्नुहोस्');
  text = text.replace(/\bListen\b/gi, 'सुन्नुहोस्');
  text = text.replace(/\bSpeak\b/gi, 'बोल्नुहोस्');
  text = text.replace(/\bStop\b/gi, 'रोक्नुहोस्');
  text = text.replace(/\bHelp\b/gi, 'सहयोग');
  text = text.replace(/\bDownload\b/gi, 'डाउनलोड');
  text = text.replace(/\bUpload\b/gi, 'अपलोड');
  text = text.replace(/\bUpdate\b/gi, 'अद्यावधिक');
  text = text.replace(/\bBack\b/gi, 'पछाडि');
  text = text.replace(/\bNext\b/gi, 'अगाडि');
  text = text.replace(/\bError\b/gi, 'त्रुटि');
  text = text.replace(/\bSuccess\b/gi, 'सफल');
  text = text.replace(/\bLogin\b|\bSign[- ]?In\b/gi, 'साइन इन');
  text = text.replace(/\bLogout\b|\bSign[- ]?Out\b/gi, 'साइन आउट');

  // 11. Remove all bullet markers & list decorators (prevents "bullet", "dot", "dash")
  text = text.replace(/^[ \t]*[•·●○■◆▪▫★☆※❖➤►▸▹-][ \t]*/gm, ' ');
  text = text.replace(/[•·●○■◆▪▫★☆※❖➤►▸▹]/g, ', ');

  // 12. Scrub ALL asterisks (*, **, ***, ＊) completely so TTS NEVER utters "asterisk"
  text = text.replace(/[\*＊]+/g, ' ');

  // 13. Clean dashes (—, –, ---) into commas so speech pauses naturally
  text = text.replace(/[\u2014\u2013]/g, ', ');
  text = text.replace(/\s+-\s+/g, ', ');
  text = text.replace(/[-_~^#]+/g, ' ');

  // 14. Replace tech symbols with words or natural speech pauses
  text = text.replace(/[&]/g, ' र ');
  text = text.replace(/[%]/g, ' प्रतिशत ');
  text = text.replace(/[+]/g, ' तथा ');
  text = text.replace(/[\/\\]/g, ' वा ');
  text = text.replace(/[:]/g, ', ');
  text = text.replace(/[;]/g, ' । ');
  text = text.replace(/[()[\]{}<>«»"“”'‘’_~^@#]/g, ' ');

  // 15. Strip standalone leading zero digits ("० ५" or bare "०") that were used as list bullets
  text = text.replace(/(?:^|\n)\s*[०0]+\s+(?=\S)/g, '\n');

  // 16. Eliminate ALL consecutive or single dots (.) so NO TTS engine can EVER say "dot"
  text = text.replace(/\.{2,}/g, ' । ');
  text = text.replace(/\./g, ' । ');

  // 17. Convert remaining ASCII digits to Devanagari numerals for native Nepali pronunciation
  text = convertAsciiDigitsToDevanagari(text);

  // 18. Normalize punctuation and whitespace
  text = text.replace(/[,،]\s*[,،]+/g, ', ');
  text = text.replace(/।\s*।+/g, ' । ');
  text = text.replace(/,\s*।/g, ' । ');
  text = text.replace(/।\s*,/g, ' । ');
  text = text.replace(/^\s*[।,]+\s*/gm, '');
  text = text.replace(/[ \t]+/g, ' ');
  text = text.replace(/\n\s*\n+/g, ' ।\n');

  return text.trim();
}

function normalizeSpokenSectionId(rawId: string, isConst: boolean): string {
  const ascii = convertDevaDigitsToAscii(String(rawId || ''))
    .replace(/^(?:धारा|दफा|नियम|निर्देशन|बुँदा|अनुसूची)\s*/i, '')
    .trim();
  if (!ascii) return '';
  // "1.1" -> "१"
  const xDot1 = ascii.match(/^([0-9]+[क-ह]?)\s*\.\s*1$/);
  if (xDot1) {
    return convertAsciiDigitsToDevanagari(xDot1[1]);
  }
  const xDotY = ascii.match(/^([0-9]+[क-ह]?)\s*\.\s*([0-9]+)$/);
  if (xDotY) {
    const subWord = isConst ? 'उपधारा' : 'उपदफा';
    return `${convertAsciiDigitsToDevanagari(xDotY[1])} ${subWord} ${convertAsciiDigitsToDevanagari(xDotY[2])}`;
  }
  return convertAsciiDigitsToDevanagari(ascii);
}

/**
 * Builds complete, natural spoken Nepali text for a stored legal section record:
 * - Constitution -> "धारा X मा यस्तो लेखिएको छ: ..."
 * - Other PDFs -> "दफा X मा यस्तो लेखिएको छ: ..."
 * - Includes main summary + updafaSummary + ALL saved updafaItems + keyObligations.
 * - Never includes PDF trailing dates or .pdf extensions.
 */
export function buildSectionSpokenNepali(params: {
  pdfName?: string;
  pdfPath?: string;
  folderName?: string;
  recordType?: string;
  sectionId?: string;
  anusuchiId?: string;
  titleName?: string;
  isAnusuchi?: boolean;
  summaryNepali?: string;
  updafaSummary?: string;
  updafaItems?: UpdafaSummaryItem[];
  keyObligations?: string[];
  includeDocNamePrefix?: boolean;
}): string {
  const isConst = isConstitutionDocument({
    pdfName: params.pdfName,
    pdfPath: params.pdfPath,
    folderName: params.folderName,
    recordType: params.recordType,
  });
  const unitWord = isConst ? 'धारा' : 'दफा';
  const subUnitWord = isConst ? 'उपधारा' : 'उपदफा';

  const cleanDocTitle = cleanPdfTitleForSpeech(params.pdfName || '');
  const secId = params.isAnusuchi
    ? normalizeSpokenSectionId(params.anusuchiId || '', isConst)
    : normalizeSpokenSectionId(params.sectionId || '', isConst);

  const cleanTitle = String(params.titleName || '')
    .replace(/^(?:अनुसूची[\s–-]*[०-९0-9]+[क-ह]?\s*[:.\-–]*\s*|[०-९0-9]+(?:\.[०-९0-9]+)?[क-ह]?\s*[.):ः–-]+\s*)/, '')
    .trim();

  let intro = '';
  if (params.isAnusuchi) {
    const anuLabel = secId ? `अनुसूची ${secId}` : 'अनुसूची';
    intro = params.includeDocNamePrefix && cleanDocTitle
      ? `${cleanDocTitle} को ${anuLabel} मा यस्तो लेखिएको छ।`
      : `${anuLabel} मा यस्तो लेखिएको छ।`;
  } else if (secId) {
    const titleClause = cleanTitle ? `, ${cleanTitle},` : '';
    intro = params.includeDocNamePrefix && cleanDocTitle
      ? `${cleanDocTitle} को ${unitWord} ${secId}${titleClause} मा यस्तो लेखिएको छ।`
      : `${unitWord} ${secId}${titleClause} मा यस्तो लेखिएको छ।`;
  } else if (cleanTitle) {
    intro = `${cleanTitle} मा यस्तो लेखिएको छ।`;
  }

  const parts: string[] = [];
  if (intro) parts.push(intro);

  const mainSum = String(params.summaryNepali || '').trim();
  if (mainSum) {
    parts.push(mainSum);
  }

  const updafaSum = String(params.updafaSummary || '').trim();
  const updafaList = Array.isArray(params.updafaItems) ? params.updafaItems : [];

  if (updafaSum && !mainSum.includes(updafaSum.slice(0, 40))) {
    parts.push(updafaSum);
  }

  if (updafaList.length > 0) {
    const spokenItems: string[] = [];
    for (const item of updafaList) {
      const rawLabel = String(item?.label || '').trim();
      const rawItemTitle = String(item?.title || '').trim();
      const rawItemSum = String(item?.summaryNepali || '').trim();
      if (!rawItemSum && !rawItemTitle) continue;

      let niceLabel = rawLabel.replace(/[()]/g, '').trim();
      if (niceLabel && !/(?:उपदफा|उपधारा|खण्ड|बुँदा)/i.test(niceLabel)) {
        niceLabel = `${subUnitWord} ${niceLabel}`;
      } else if (isConst && niceLabel) {
        niceLabel = niceLabel.replace(/उपदफा/gi, 'उपधारा');
      }

      const obligationsText =
        Array.isArray(item?.obligations) && item.obligations.length > 0
          ? ` मुख्य बुँदा: ${item.obligations.filter(Boolean).join(', ')}।`
          : '';

      const itemLead = [niceLabel, rawItemTitle].filter(Boolean).join(', ');
      spokenItems.push(`${itemLead ? `${itemLead}: ` : ''}${rawItemSum}${obligationsText}`.trim());
    }
    if (spokenItems.length > 0) {
      parts.push(spokenItems.join(' । '));
    }
  }

  const obligations = Array.isArray(params.keyObligations)
    ? params.keyObligations.map(x => String(x || '').trim()).filter(Boolean)
    : [];
  if (obligations.length > 0) {
    const missingObs = obligations.filter(o => !mainSum.includes(o.slice(0, 25)));
    if (missingObs.length > 0) {
      parts.push(`मुख्य प्रावधानहरू: ${missingObs.join(', ')}।`);
    }
  }

  return cleanSpokenNepali(parts.join(' '), { isConstitution: isConst });
}
