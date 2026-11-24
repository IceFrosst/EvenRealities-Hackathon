import type { DataMode, SupportedLocale, VerdictDecision } from '../contracts/index.ts';

export interface LocaleMetadata {
  readonly code: SupportedLocale;
  readonly nativeName: string;
  readonly englishName: string;
  readonly direction: 'ltr' | 'rtl';
  readonly verdictLabels: Record<VerdictDecision, string>;
  readonly pttPrompt: string;
  readonly listeningPrompt: string;
}

export const LOCALE_METADATA: Record<SupportedLocale, LocaleMetadata> = {
  en: {
    code: 'en',
    nativeName: 'English',
    englishName: 'English',
    direction: 'ltr',
    verdictLabels: {
      YES: 'YES',
      NO: 'NO',
      CLARIFY: 'CLARIFY',
      REFRESH_REQUIRED: 'REFRESH',
    },
    pttPrompt: 'Hold temple or ring to speak',
    listeningPrompt: 'Listening… release to check',
  },
  zh: {
    code: 'zh',
    nativeName: '中文',
    englishName: 'Mandarin Chinese',
    direction: 'ltr',
    verdictLabels: {
      YES: '可以',
      NO: '不建议',
      CLARIFY: '请确认',
      REFRESH_REQUIRED: '请刷新',
    },
    pttPrompt: '长按镜腿或戒指说话',
    listeningPrompt: '正在聆听…松开以检查',
  },
  hi: {
    code: 'hi',
    nativeName: 'हिन्दी',
    englishName: 'Hindi',
    direction: 'ltr',
    verdictLabels: {
      YES: 'हाँ',
      NO: 'नहीं',
      CLARIFY: 'स्पष्ट करें',
      REFRESH_REQUIRED: 'रीफ़्रेश करें',
    },
    pttPrompt: 'बोलने के लिए दबाकर रखें',
    listeningPrompt: 'सुन रहा है… जांचने के लिए छोड़ें',
  },
  es: {
    code: 'es',
    nativeName: 'Español',
    englishName: 'Spanish',
    direction: 'ltr',
    verdictLabels: {
      YES: 'SÍ',
      NO: 'NO',
      CLARIFY: 'ACLARAR',
      REFRESH_REQUIRED: 'ACTUALIZAR',
    },
    pttPrompt: 'Mantén pulsado para hablar',
    listeningPrompt: 'Escuchando… suelta para comprobar',
  },
  ar: {
    code: 'ar',
    nativeName: 'العربية',
    englishName: 'Arabic',
    direction: 'rtl',
    verdictLabels: {
      YES: 'نعم',
      NO: 'لا',
      CLARIFY: 'توضيح',
      REFRESH_REQUIRED: 'تحديث',
    },
    pttPrompt: 'اضغط مطولاً للتحدث',
    listeningPrompt: 'جارٍ الاستماع… اترك للتحقق',
  },
  fr: {
    code: 'fr',
    nativeName: 'Français',
    englishName: 'French',
    direction: 'ltr',
    verdictLabels: {
      YES: 'OUI',
      NO: 'NON',
      CLARIFY: 'PRÉCISER',
      REFRESH_REQUIRED: 'ACTUALISER',
    },
    pttPrompt: 'Maintenir pour parler',
    listeningPrompt: 'Écoute… relâcher pour vérifier',
  },
  bn: {
    code: 'bn',
    nativeName: 'বাংলা',
    englishName: 'Bengali',
    direction: 'ltr',
    verdictLabels: {
      YES: 'হ্যাঁ',
      NO: 'না',
      CLARIFY: 'স্পষ্ট করুন',
      REFRESH_REQUIRED: 'রিফ্রেশ করুন',
    },
    pttPrompt: 'কথা বলতে ধরে রাখুন',
    listeningPrompt: 'শুনছে… যাচাই করতে ছাড়ুন',
  },
};

export function getDataModeBanner(dataMode: DataMode): string {
  return dataMode === 'SYNTHETIC_SESSION' ? 'SYNTHETIC · SESSION ONLY' : 'KEYLESS · FIXTURE';
}
