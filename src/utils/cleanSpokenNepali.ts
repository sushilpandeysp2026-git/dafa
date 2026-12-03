// Specialized text sanitizer for natural, fluent Nepali TTS & SpeechSynthesis.
// Strictly strips all asterisks (*), dots (.), bullets (•), markdown symbols, and translates
// common English tech/legal terms into natural fluent Devanagari so TTS never speaks
// "dot", "asterisk", "bullet", "slash", or broken punctuation.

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

function convertAsciiDigitsToDevanagari(text: string): string {
  return text.replace(/\d/g, d => ASCII_TO_DEVA_DIGITS[d] || d);
}

/**
 * Cleans any text into crystal-clear, fluent spoken Nepali.
 * Eliminates all "dot", "asterisk", "bullet" pronunciations.
 */
export function cleanSpokenNepali(rawText: string): string {
  if (!rawText) return '';

  let text = String(rawText);

  // 1. Remove raw URLs and code blocks completely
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

  // 5. Expand Nepali abbreviations and sub-clauses so TTS never says "डट" or "dot" or "कन्ट्रोल"
  // Expand subclauses like "दफा १(क)" -> "दफा १ उपदफा क"
  text = text.replace(/([०-९\d]+)\s*\(\s*([क-हa-z०-९\d]+)\s*\)/gi, '$1 उपदफा $2');
  text = text.replace(/\bउपदफा\s*\(\s*([क-हa-z०-९\d]+)\s*\)/gi, 'उपदफा $1');
  text = text.replace(/\bखण्ड\s*\(\s*([क-हa-z०-९\d]+)\s*\)/gi, 'खण्ड $1');

  // Decimal numbers like "१.५" or "2.5" -> "१ दशमलव ५"
  text = text.replace(/([०-९\d]+)\.([०-९\d]+)/g, '$1 दशमलव $2');

  // Abbreviations
  text = text.replace(/\bपृ[\.०]\s*(\d+|[०-९]+)/gi, 'पृष्ठ $1');
  text = text.replace(/\bपृ[\.०]/gi, 'पृष्ठ ');
  text = text.replace(/\bनं[\.०]\s*(\d+|[०-९]+)/gi, 'नम्बर $1');
  text = text.replace(/\bनं[\.०]/gi, 'नम्बर ');
  text = text.replace(/\bक्र[\.०]\s*सं[\.०]/gi, 'क्रम सङ्ख्या ');
  text = text.replace(/\bद[\.०]\s*(\d+|[०-९]+)/gi, 'दफा $1');
  text = text.replace(/\bदफा[\.०]/gi, 'दफा ');
  text = text.replace(/\bधारा[\.०]/gi, 'धारा ');
  text = text.replace(/\bऐ[\.०]/gi, 'ऐन ');
  text = text.replace(/\bवि[\.०]\s*सं[\.०]/gi, 'विक्रम संवत् ');
  text = text.replace(/\bई[\.०]\s*सं[\.०]/gi, 'इस्वी संवत् ');
  text = text.replace(/\bआ[\.०]\s*व[\.०]/gi, 'आर्थिक वर्ष ');
  text = text.replace(/\bने[\.०]\s*का[\.०]\s*प[\.०]/gi, 'नेपाल कानुन पत्रिका ');
  text = text.replace(/\bप्रा[\.०]\s*लि[\.०]/gi, 'प्राइभेट लिमिटेड ');
  text = text.replace(/\bमु[\.०]\s*नं[\.०]/gi, 'मुद्दा नम्बर ');
  text = text.replace(/\bफै[\.०]\s*नं[\.०]/gi, 'फैसला नम्बर ');
  text = text.replace(/\bअनु[\.०]/gi, 'अनुसूची ');
  text = text.replace(/\bन[\.०]\s*पा[\.०]/gi, 'नगरपालिका ');
  text = text.replace(/\bगा[\.०]\s*पा[\.०]/gi, 'गाउँपालिका ');
  text = text.replace(/\bजि[\.०]/gi, 'जिल्ला ');
  text = text.replace(/\bरू[\.०]|\bरु[\.०]/gi, 'रुपैयाँ ');
  text = text.replace(/\bप्रा[\.०]/gi, 'प्रावधान ');
  text = text.replace(/\bसं[\.०]/gi, 'संवत् ');

  // 6. Common English tech/legal terms into natural fluent Devanagari
  text = text.replace(/\bPDF\b|\bpdf\b|\bPdf\b/gi, 'पिडिएफ');
  text = text.replace(/\bSection\b|\bSec\b/gi, 'दफा');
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

  // 7. Remove all bullet markers & list decorators (CRITICAL: prevents "bullet", "dot", "dash" speech)
  text = text.replace(/^[ \t]*[•·●○■◆▪▫★☆-][ \t]*/gm, ' ');
  text = text.replace(/[•·●○■◆▪▫★☆]/g, ', ');

  // 8. Scrub ALL asterisks (*, **, ***) completely so TTS NEVER utters "asterisk" or "star"
  text = text.replace(/\*+/g, ' ');

  // 9. Clean dashes (—, –, ---) into commas so speech pauses naturally
  text = text.replace(/[\u2014\u2013]/g, ', ');
  text = text.replace(/\s+-\s+/g, ', ');
  text = text.replace(/[-_~^#]+/g, ' ');

  // 10. Replace tech symbols with words or natural speech pauses
  text = text.replace(/[&]/g, ' र ');
  text = text.replace(/[%]/g, ' प्रतिशत ');
  text = text.replace(/[+]/g, ' तथा ');
  text = text.replace(/[\/\\]/g, ' वा ');
  text = text.replace(/[:]/g, ', ');
  text = text.replace(/[;]/g, ' । ');
  text = text.replace(/[()[\]{}<>«»"“”'‘’_~^@#]/g, ' ');

  // 11. Eliminate all trailing/consecutive dots (e.g. "..." or "..") -> single Nepali full-stop
  text = text.replace(/\.{2,}/g, ' । ');

  // 12. Convert EVERY remaining period (.) into a Nepali purna-biram '।' so NO engine speaks "dot"
  text = text.replace(/\./g, ' । ');

  // 13. Convert English ASCII digits to Devanagari numerals for native Nepali pronunciation
  text = convertAsciiDigitsToDevanagari(text);

  // 14. Normalize punctuation and whitespace
  text = text.replace(/[,،]\s*[,،]+/g, ', ');
  text = text.replace(/।\s*।+/g, ' । ');
  text = text.replace(/,\s*।/g, ' । ');
  text = text.replace(/।\s*,/g, ' । ');
  text = text.replace(/[ \t]+/g, ' ');
  text = text.replace(/\n\s*\n+/g, ' ।\n');

  return text.trim();
}
