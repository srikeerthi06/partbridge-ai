export type AppLanguage = 'mr-IN' | 'te-IN' | 'en-IN' | 'hi-IN';

export const DEFAULT_LANGUAGE: AppLanguage = 'mr-IN';

export interface LanguageOption {
  code: AppLanguage;
  nativeLabel: string;
  englishLabel: string;
  shortTag: string;
  isPrimary?: boolean;
}

export const LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  {
    code: 'mr-IN',
    nativeLabel: 'मराठी',
    englishLabel: 'Marathi',
    shortTag: 'MR',
    isPrimary: true,
  },
  {
    code: 'te-IN',
    nativeLabel: 'తెలుగు',
    englishLabel: 'Telugu',
    shortTag: 'TE',
  },
  {
    code: 'en-IN',
    nativeLabel: 'English',
    englishLabel: 'English (India)',
    shortTag: 'EN',
  },
  {
    code: 'hi-IN',
    nativeLabel: 'हिन्दी',
    englishLabel: 'Hindi',
    shortTag: 'HI',
  },
] as const;

export function isAppLanguage(value: unknown): value is AppLanguage {
  return value === 'mr-IN' || value === 'te-IN' || value === 'en-IN' || value === 'hi-IN';
}

export function normalizeAppLanguage(
  value: unknown,
  fallback: AppLanguage = DEFAULT_LANGUAGE,
): AppLanguage {
  return isAppLanguage(value) ? value : fallback;
}

export function getLanguageOption(lang: AppLanguage): LanguageOption {
  return LANGUAGE_OPTIONS.find((item) => item.code === lang) ?? LANGUAGE_OPTIONS[0];
}

export interface AgentLocalizedStrings {
  buyerPlaceholder: string;
  supplierPlaceholder: string;
  buyerQuickPrompts: readonly string[];
  supplierQuickPrompts: readonly string[];
  reviewBeforeSendHint: string;
  stopSpeakingLabel: string;
}

export const AGENT_LOCALIZED_STRINGS: Record<AppLanguage, AgentLocalizedStrings> = {
  'mr-IN': {
    buyerPlaceholder: 'मशीन मॉडेल, पार्ट नंबर किंवा प्रश्न मराठीत विचारा (उदा. HAAS-VF2 6205-2RS)...',
    supplierPlaceholder: 'इन्व्हेंटरी, स्टॉक किंवा कोटेशन विनंतीबद्दल मराठीत विचारा...',
    buyerQuickPrompts: [
      'मला HAAS-VF2 मशीनसाठी 6205-2RS बियरिंग स्पेअर पार्ट पाहिजे.',
      'माझी सध्याची कोटेशन्स आणि ऑर्डर दाखवा.',
      'SKF 7008C-2RZ-HQ1 कॅटलॉगमध्ये शोधा.',
    ],
    supplierQuickPrompts: [
      'माझी उपलब्ध इन्व्हेंटरी दाखवा.',
      'माझ्या कमी स्टॉक (low-stock) आयटम्स दाखवा.',
      'आलेल्या कोटेशन विनंत्यांची माहिती दाखवा.',
    ],
    reviewBeforeSendHint: 'आवाजातून तयार झालेला मजकूर पाठवण्यापूर्वी तपासा व आवश्यक असल्यास बदला.',
    stopSpeakingLabel: 'वाचन थांबवा',
  },
  'te-IN': {
    buyerPlaceholder: 'మెషిన్ మోడల్, పార్ట్ నంబర్ లేదా మీ ప్రశ్నను తెలుగులో అడగండి...',
    supplierPlaceholder: 'మీ ఇన్వెంటరీ, స్టాక్ లేదా కొటేషన్ అభ్యర్థనల గురించి అడగండి...',
    buyerQuickPrompts: [
      'HAAS-VF2 కోసం 6205-2RS బేరింగ్ క్యాటలాగ్‌లో శోధించండి.',
      'నా కొటేషన్లు మరియు ఆర్డర్లు చూపించండి.',
    ],
    supplierQuickPrompts: [
      'నా అందుబాటులో ఉన్న ఇన్వెంటరీ చూపించండి.',
      'తక్కువ స్టాక్ ఉన్న ఐటమ్స్ చూపించండి.',
    ],
    reviewBeforeSendHint: 'పంపే ముందు వాయిస్ ట్రాన్స్‌క్రిప్ట్‌ను పరిశీలించి సరిచేయవచ్చు.',
    stopSpeakingLabel: 'ఆపండి',
  },
  'en-IN': {
    buyerPlaceholder: 'Ask about machine model, part number, brand, or quotations...',
    supplierPlaceholder: 'Ask about your private inventory, stock, or incoming quotation requests...',
    buyerQuickPrompts: [
      'Find 6205-2RS bearing for HAAS-VF2 in the catalogue.',
      'Show my received quotations and orders.',
    ],
    supplierQuickPrompts: [
      'Show my available inventory.',
      'Show my low-stock items and latest quotation requests.',
    ],
    reviewBeforeSendHint: 'Review or edit your voice transcript before sending.',
    stopSpeakingLabel: 'Stop Voice',
  },
  'hi-IN': {
    buyerPlaceholder: 'मशीन मॉडल, पार्ट नंबर या प्रश्न हिन्दी में पूछें...',
    supplierPlaceholder: 'अपनी इन्वेंटरी, स्टॉक या कोटेशन अनुरोधों के बारे में पूछें...',
    buyerQuickPrompts: [
      'HAAS-VF2 के लिए 6205-2RS बेयरिंग कैटलॉग में खोजें।',
      'मेरे कोटेशन और ऑर्डर दिखाएँ।',
    ],
    supplierQuickPrompts: [
      'मेरी उपलब्ध इन्वेंटरी दिखाएँ।',
      'मेरे कम स्टॉक वाले आइटम दिखाएँ।',
    ],
    reviewBeforeSendHint: 'भेजने से पहले आवाज़ से बने टेक्स्ट को जाँचें और सुधारें।',
    stopSpeakingLabel: 'बोलना रोकें',
  },
};
