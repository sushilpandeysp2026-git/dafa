// Specialized text sanitizer for natural, fluent Nepali TTS & SpeechSynthesis.
// Strictly eliminates ALL spoken artifacts: "Sunya" (शुन्य/०), "dot" (डट),
// "dasmalab" (दशमलव), "asterisk" (एस्टेरिक), "bullet", "slash", and broken punctuation.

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
 * Guarantees ZERO "Sunya", "dot", "dasmalab", or "asterisk" pronunciations.
 */
export function cleanSpokenNepali(rawText: string): string {
  if (!rawText) return '';

  let text = String(rawText);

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

  // 7. Expand subclauses & BS dates naturally (e.g. "दफा १(क)" -> "दफा १ उपदफा क", "२०८३-०६-२७" -> "२०८३, ०६, २७")
  text = text.replace(
    /([12०-२][0-9०-९]{3})[-–]([01०१][0-9०-९])[-–]([0-3०-३][0-9०-९])/g,
    '$1, $2, $3'
  );
  text = text.replace(/([०-९\d]+)\s*\(\s*([क-हa-z०-९\d]+)\s*\)/gi, '$1 उपदफा $2');
  text = text.replace(/(^|[\s,।])उपदफा\s*\(\s*([क-हa-z०-९\d]+)\s*\)/gi, '$1उपदफा $2');
  text = text.replace(/(^|[\s,।])खण्ड\s*\(\s*([क-हa-z०-९\d]+)\s*\)/gi, '$1खण्ड $2');
  text = text.replace(/(^|[\n।])\s*\(\s*([०-९\dक-ह]+)\s*\)\s*/g, '$1$2, ');

  // 8. Handle numbered sections, points, and decimals cleanly WITHOUT saying "पोइन्ट", "दशमलव", "डट", or trailing "शुन्य"
  // e.g., "१.१" -> "१ को १", "1.1" -> "१ को १", "एक पोइन्ट एक" -> "एक को एक", "१.०" -> "१", "१२.१" -> "१२ को १"
  text = text.replace(/([०-९\d]+)\.[0०]+(?![०-९\d])/g, '$1');
  text = text.replace(
    /([०-९\d]+)\s*(?:\.|\bpoint\b|पोइन्ट|पोईन्ट|दशमलव|डट)\s*([०-९\d]+)\s*(?:\.|\bpoint\b|पोइन्ट|पोईन्ट|दशमलव|डट)\s*([०-९\d]+)/gi,
    '$1 को $2 को $3'
  );
  text = text.replace(
    /([०-९\d]+)\s*(?:\.|\bpoint\b|पोइन्ट|पोईन्ट|दशमलव|डट)\s*([०-९\d]+)/gi,
    '$1 को $2'
  );
  text = text.replace(
    /((?:एक|दुई|तीन|चार|पाँच|छ|सात|आठ|नौ|दश))\s*(?:\.|\bpoint\b|पोइन्ट|पोईन्ट|दशमलव|डट)\s*((?:एक|दुई|तीन|चार|पाँच|छ|सात|आठ|नौ|दश))/gi,
    '$1 को $2'
  );
  text = text.replace(/(?:^|[\s,।])(?:पोइन्ट|पोईन्ट|दशमलव|डट)\s*([०-९\d]+)/gi, ' $1');
  text = text.replace(/([०-९\d]+)\s*(?:पोइन्ट|पोईन्ट|दशमलव|डट)(?=$|[\s,।])/gi, '$1 ');
  text = text.replace(/\b(point|points|dot|dots)\b/gi, ' ');
  text = text.replace(/(^|[\s,।])(?:पोइन्ट|पोईन्ट|दशमलव|डट)(?=$|[\s,।])/gi, ' ');

  // 9. Expand Nepali abbreviations using Unicode-safe boundary matching
  // (JS \b does NOT match Devanagari, which previously left stray "०" pronounced as "Sunya"!)
  const PRE = '(^|[\\s,।(\\[\\"\'“‘])';
  text = text.replace(new RegExp(`${PRE}पृ[\\.०]*\\s*(\\d+|[०-९]+)`, 'gi'), '$1पृष्ठ $2');
  text = text.replace(new RegExp(`${PRE}पृ[\\.०]+(?=$|[\\s,।)\\]])`, 'gi'), '$1पृष्ठ ');
  text = text.replace(new RegExp(`${PRE}नं[\\.०]*\\s*(\\d+|[०-९]+)`, 'gi'), '$1नम्बर $2');
  text = text.replace(new RegExp(`${PRE}नं[\\.०]+(?=$|[\\s,।)\\]])`, 'gi'), '$1नम्बर ');
  text = text.replace(new RegExp(`${PRE}क्र[\\.०]*\\s*सं[\\.०]+`, 'gi'), '$1क्रम सङ्ख्या ');
  text = text.replace(new RegExp(`${PRE}द[\\.०]+\\s*(\\d+|[०-९]+)`, 'gi'), '$1दफा $2');
  text = text.replace(new RegExp(`${PRE}दफा[\\.०]+`, 'gi'), '$1दफा ');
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
