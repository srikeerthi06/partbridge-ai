export type AppLanguage =
  | 'mr-IN'
  | 'te-IN'
  | 'en-IN'
  | 'hi-IN'
  | 'ta-IN'
  | 'kn-IN'
  | 'gu-IN'
  | 'bn-IN'
  | 'pa-IN';

export const DEFAULT_LANGUAGE: AppLanguage = 'mr-IN';

export type BackendAppLanguage = 'mr-IN' | 'te-IN' | 'en-IN' | 'hi-IN';

export interface LanguageOption {
  code: AppLanguage;
  nativeLabel: string;
  englishLabel: string;
  shortTag: string;
  isPrimary?: boolean;
}

export const LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  { code: 'mr-IN', nativeLabel: 'मराठी', englishLabel: 'Marathi', shortTag: 'MR', isPrimary: true },
  { code: 'te-IN', nativeLabel: 'తెలుగు', englishLabel: 'Telugu', shortTag: 'TE' },
  { code: 'en-IN', nativeLabel: 'English', englishLabel: 'English (India)', shortTag: 'EN' },
  { code: 'hi-IN', nativeLabel: 'हिन्दी', englishLabel: 'Hindi', shortTag: 'HI' },
  { code: 'ta-IN', nativeLabel: 'தமிழ்', englishLabel: 'Tamil', shortTag: 'TA' },
  { code: 'kn-IN', nativeLabel: 'ಕನ್ನಡ', englishLabel: 'Kannada', shortTag: 'KN' },
  { code: 'gu-IN', nativeLabel: 'ગુજરાતી', englishLabel: 'Gujarati', shortTag: 'GU' },
  { code: 'bn-IN', nativeLabel: 'বাংলা', englishLabel: 'Bengali', shortTag: 'BN' },
  { code: 'pa-IN', nativeLabel: 'ਪੰਜਾਬੀ', englishLabel: 'Punjabi', shortTag: 'PA' },
] as const;

const VALID_CODES = new Set<string>(LANGUAGE_OPTIONS.map((o) => o.code));

export function isAppLanguage(value: unknown): value is AppLanguage {
  return typeof value === 'string' && VALID_CODES.has(value);
}

export function isBackendSupportedLanguage(value: unknown): value is BackendAppLanguage {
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
  'ta-IN': {
    buyerPlaceholder: 'இயந்திர மாடல், பார்ட் எண் அல்லது கேள்வியைத் தமிழில் கேளுங்கள்...',
    supplierPlaceholder: 'உங்கள் சரக்கு, ஸ்டாக் அல்லது கொட்டேஷன் கோரிக்கைகளைக் கேளுங்கள்...',
    buyerQuickPrompts: [
      'HAAS-VF2 க்கான 6205-2RS பேரிங் தேடவும்.',
      'எனது கொட்டேஷன்கள் மற்றும் ஆர்டர்களைக் காட்டு.',
    ],
    supplierQuickPrompts: [
      'எனது கிடைக்கக்கூடிய சரக்குகளைக் காட்டு.',
      'குறைந்த ஸ்டாக் உள்ள பொருட்களைக் காட்டு.',
    ],
    reviewBeforeSendHint: 'அனுப்புவதற்கு முன் குரல் உரையைச் சரிபார்க்கவும்.',
    stopSpeakingLabel: 'நிறுத்து',
  },
  'kn-IN': {
    buyerPlaceholder: 'ಯಂತ್ರ ಮಾದರಿ, ಪಾರ್ಟ್ ಸಂಖ್ಯೆ ಅಥವಾ ಪ್ರಶ್ನೆಯನ್ನು ಕನ್ನಡದಲ್ಲಿ ಕೇಳಿ...',
    supplierPlaceholder: 'ನಿಮ್ಮ ದಾಸ್ತಾನು, ಸ್ಟಾಕ್ ಅಥವಾ ಕೊಟೇಶನ್ ವಿನಂತಿಗಳ ಬಗ್ಗೆ ಕೇಳಿ...',
    buyerQuickPrompts: [
      'HAAS-VF2 ಗಾಗಿ 6205-2RS ಬೇರಿಂಗ್ ಹುಡುಕಿ.',
      'ನನ್ನ ಕೊಟೇಶನ್‌ಗಳು ಮತ್ತು ಆರ್ಡರ್‌ಗಳನ್ನು ತೋರಿಸಿ.',
    ],
    supplierQuickPrompts: [
      'ನನ್ನ ಲಭ್ಯವಿರುವ ದಾಸ್ತಾನು ತೋರಿಸಿ.',
      'ಕಡಿಮೆ ಸ್ಟಾಕ್ ಇರುವ ವಸ್ತುಗಳನ್ನು ತೋರಿಸಿ.',
    ],
    reviewBeforeSendHint: 'ಕಳುಹಿಸುವ ಮೊದಲು ಧ್ವನಿ ಪಠ್ಯವನ್ನು ಪರಿಶೀಲಿಸಿ.',
    stopSpeakingLabel: 'ನಿಲ್ಲಿಸಿ',
  },
  'gu-IN': {
    buyerPlaceholder: 'મશીન મોડેલ, પાર્ટ નંબર અથવા પ્રશ્ન ગુજરાતીમાં પૂછો...',
    supplierPlaceholder: 'તમારી ઇન્વેન્ટરી, સ્ટોક અથવા કોટેશન વિનંતીઓ વિશે પૂછો...',
    buyerQuickPrompts: [
      'HAAS-VF2 માટે 6205-2RS બેરિંગ શોધો.',
      'મારા કોટેશન અને ઓર્ડર બતાવો.',
    ],
    supplierQuickPrompts: [
      'મારી ઉપલબ્ધ ઇન્વેન્ટરી બતાવો.',
      'ઓછા સ્ટોક વાળી વસ્તુઓ બતાવો.',
    ],
    reviewBeforeSendHint: 'મોકલતા પહેલા વૉઇસ ટેક્સ્ટ તપાસો.',
    stopSpeakingLabel: 'બંધ કરો',
  },
  'bn-IN': {
    buyerPlaceholder: 'মেশিন মডেল, পার্ট নম্বর বা প্রশ্ন বাংলায় জিজ্ঞাসা করুন...',
    supplierPlaceholder: 'আপনার ইনভেন্টরি, স্টক বা কোটেশন অনুরোধ সম্পর্কে জিজ্ঞাসা করুন...',
    buyerQuickPrompts: [
      'HAAS-VF2 এর জন্য 6205-2RS বিয়ারিং খুঁজুন।',
      'আমার কোটেশন ও অর্ডার দেখান।',
    ],
    supplierQuickPrompts: [
      'আমার উপলব্ধ ইনভেন্টরি দেখান।',
      'কম স্টক থাকা আইটেমগুলো দেখান।',
    ],
    reviewBeforeSendHint: 'পাঠানোর আগে ভয়েস টেক্সটটি যাচাই করুন।',
    stopSpeakingLabel: 'থামান',
  },
  'pa-IN': {
    buyerPlaceholder: 'ਮਸ਼ੀਨ ਮਾਡਲ, ਪਾਰਟ ਨੰਬਰ ਜਾਂ ਸਵਾਲ ਪੰਜਾਬੀ ਵਿੱਚ ਪੁੱਛੋ...',
    supplierPlaceholder: 'ਆਪਣੀ ਇਨਵੈਂਟਰੀ, ਸਟਾਕ ਜਾਂ ਕੋਟੇਸ਼ਨ ਬੇਨਤੀਆਂ ਬਾਰੇ ਪੁੱਛੋ...',
    buyerQuickPrompts: [
      'HAAS-VF2 ਲਈ 6205-2RS ਬੇਅਰਿੰਗ ਲੱਭੋ।',
      'ਮੇਰੇ ਕੋਟੇਸ਼ਨ ਅਤੇ ਆਰਡਰ ਦਿਖਾਓ।',
    ],
    supplierQuickPrompts: [
      'ਮੇਰੀ ਉਪਲਬਧ ਇਨਵੈਂਟਰੀ ਦਿਖਾਓ।',
      'ਘੱਟ ਸਟਾਕ ਵਾਲੀਆਂ ਚੀਜ਼ਾਂ ਦਿਖਾਓ।',
    ],
    reviewBeforeSendHint: 'ਭੇਜਣ ਤੋਂ ਪਹਿਲਾਂ ਵਾਇਸ ਟੈਕਸਟ ਦੀ ਜਾਂਚ ਕਰੋ।',
    stopSpeakingLabel: 'ਰੋਕੋ',
  },
};
