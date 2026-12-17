export function buildSabdakoshPromptTemplate(params: {
  pdfBaseName: string;
  withPdfs: string;
  startPage: number;
  endPage: number;
  extractedPages: Array<{ pageNumber: number; text: string }>;
  outputFormat: 'text' | 'json';
}): string {
  const { pdfBaseName, withPdfs, startPage, endPage, extractedPages, outputFormat } = params;
  const combinedSample = extractedPages
    .map(p => `--- पृष्ठ ${p.pageNumber} ---\n${p.text}`)
    .join('\n\n');

  if (outputFormat === 'text') {
    return `तपाईं नेपालको भूमि व्यवस्था, मालपोत, नापी र कानुन सम्बन्धी एक विज्ञ कानुनी शब्दकोश सम्पादक हुनुहुन्छ।

तल "${pdfBaseName}" (पृष्ठ ${startPage} देखि ${endPage}) बाट निकालिएको पाठ दिइएको छ। PDF मा भएका प्रत्येक शब्द र त्यसको **सटीक अर्थ (Exact Verbatim Meaning)** शुद्ध नेपाली युनिकोड (Text-to-Text) मा तलको सादा पाठ ढाँचामा निकाल्नुहोस्।

【अनिवार्य निर्देशनहरू】:
१. JSON होइन, सिधै तलको **सादा Text ढाँचा (Text-to-Text)** मा उत्तर दिनुहोस् र प्रत्येक प्रविष्टिलाई "---" ले छुट्याउनुहोस्।
२. अर्थ संक्षेप वा अनुमान नगर्नुहोस् — PDF मा लेखिए अनुसार पूर्ण र सटीक परिभाषा राख्नुहोस्।
३. प्रत्येक शब्दका लागि निम्न लाइनहरू राख्नुहोस्:
शब्द: <शुद्ध नेपाली शब्द>
रोमन: <अंग्रेजी रोमन हिज्जे>
अंग्रेजी: <PDF मा भए अनुसार अंग्रेजी शब्द>
पृष्ठ: <PDF पृष्ठ नम्बर>
सन्दर्भ: ${pdfBaseName}
अर्थ: <PDF मा दिइएको पूरा र सटीक नेपाली अर्थ/परिभाषा>
---

【उदाहरण ढाँचा】:
शब्द: अकर
रोमन: akar
अंग्रेजी: tax free, without tax
पृष्ठ: ${startPage}
सन्दर्भ: भूमि शब्दकोश (तेस्रो संशोधन २०७७)
अर्थ: सरकारी वा गैरसरकारी कर, पोत, शुल्क आदि नलाग्ने। कर मिनाहा भएको।
---

【PDF स्रोत पाठ】:
${combinedSample.slice(0, 45000)}
`;
  }

  return `तपाईं नेपालको भूमि व्यवस्था, मालपोत, नापी र कानुन सम्बन्धी एक विज्ञ कानुनी शब्दकोश विश्लेषक हुनुहुन्छ।

तल "${pdfBaseName}" (पृष्ठ ${startPage} देखि ${endPage}) बाट निकालिएको पाठ दिइएको छ। यो पाठबाट प्रत्येक शब्दको आधिकारिक र सटीक परिभाषा पहिचान गरी केवल तलको JSON ढाँचामा रूपान्तरण गर्नुहोस्।

【अनिवार्य निर्देशनहरू】:
१. कुनै भूमिका वा markdown ब्याख्या बिना केवल शुद्ध JSON ढाँचामा उत्तर दिनुहोस्।
२. प्रत्येक शब्दको अर्थ PDF मा लेखिए अनुसार **सटीक (Exact)** राख्नुहोस्।
३. प्रत्येक शब्दका लागि निम्न कीहरू (Keys) अनिवार्य भर्नुहोस्:
   - "word": शुद्ध नेपाली शब्द (उदा. "अव्यवस्थित बसोबासी", "मोहियानी हक", "कित्ताकाट")
   - "romanized": अंग्रेजी रोमन हिज्जे (उदा. "abyabasthit basobasi")
   - "englishTerm": मिल्ने अंग्रेजी कानुनी/प्रशासनिक शब्द (उदा. "Unorganized Settler")
   - "meaningNepali": PDF मा दिइएको स्पष्ट र सटीक नेपाली अर्थ/परिभाषा
   - "category": वर्ग (उदा. "भूमि व्यवस्थापन" / "मालपोत प्रशासन" / "नापी" / "कानुन")
   - "referenceLaw": सम्बन्धित नेपाल कानुन वा दफा (अन्यथा "भूमि शब्दकोश २०७७")
   - "page": PDF को पृष्ठ नम्बर (उदा. "${startPage}")
   - "examples": शब्द प्रयोग वा उदाहरणका बुँदाहरू (array)

【अपेक्षित JSON ढाँचा】:
{
  "sourcePdfName": "${pdfBaseName}",
  "sourcePdfPath": "${withPdfs}",
  "entries": [
    {
      "word": "...",
      "romanized": "...",
      "englishTerm": "...",
      "meaningNepali": "...",
      "category": "...",
      "referenceLaw": "...",
      "page": "...",
      "examples": ["..."]
    }
  ]
}

【स्रोत पाठ】:
${combinedSample.slice(0, 45000)}
`;
}
