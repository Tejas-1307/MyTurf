import { AppLanguage, formatCurrency, formatDate } from './formatters'

export type CommTemplateKey =
  | 'bookingConfirmation'
  | 'paymentReminder'
  | 'cancellation'
  | 'membershipRenewal'
  | 'eventQuotation'

export interface CommParams {
  businessName?: string
  customerName: string
  groundName?: string
  date?: string
  timeSlot?: string
  amount?: number
  reference?: string
}

const TEMPLATES: Record<AppLanguage, Record<CommTemplateKey, (p: CommParams) => string>> = {
  en: {
    bookingConfirmation: (p) =>
      `Hello ${p.customerName}, your booking at ${p.businessName || 'MyTurf'}${p.groundName ? ` (${p.groundName})` : ''} for ${formatDate(p.date || new Date(), 'en')} ${p.timeSlot || ''} is confirmed. Ref: ${p.reference || '-'}. Amount: ${formatCurrency(p.amount, 'en')}.`,
    paymentReminder: (p) =>
      `Hello ${p.customerName}, friendly reminder from ${p.businessName || 'MyTurf'}: an amount of ${formatCurrency(p.amount, 'en')} is pending for your turf booking (${p.reference || '-'}). Please complete payment before arrival.`,
    cancellation: (p) =>
      `Hello ${p.customerName}, your booking (${p.reference || '-'}) at ${p.businessName || 'MyTurf'} has been cancelled as requested.`,
    membershipRenewal: (p) =>
      `Hello ${p.customerName}, your turf membership at ${p.businessName || 'MyTurf'} is due for renewal on ${formatDate(p.date || new Date(), 'en')}. Reply to reserve your recurring slot!`,
    eventQuotation: (p) =>
      `Hello ${p.customerName}, thank you for contacting ${p.businessName || 'MyTurf'}. Estimated quotation for your upcoming event on ${formatDate(p.date || new Date(), 'en')} is ${formatCurrency(p.amount, 'en')}.`,
  },
  mr: {
    bookingConfirmation: (p) =>
      `नमस्कार ${p.customerName}, ${p.businessName || 'MyTurf'}${p.groundName ? ` (${p.groundName})` : ''} येथे ${formatDate(p.date || new Date(), 'mr')} रोजी ${p.timeSlot || ''} साठी तुमचे बुकिंग निश्चित झाले आहे. संदर्भ क्र.: ${p.reference || '-'}. रक्कम: ${formatCurrency(p.amount, 'mr')}.`,
    paymentReminder: (p) =>
      `नमस्कार ${p.customerName}, ${p.businessName || 'MyTurf'} कडून स्मरणपत्र: तुमच्या बुकिंगची (${p.reference || '-'}) ${formatCurrency(p.amount, 'mr')} रक्कम प्रलंबित आहे. कृपया खेळण्यापूर्वी पेमेंट पूर्ण करा.`,
    cancellation: (p) =>
      `नमस्कार ${p.customerName}, ${p.businessName || 'MyTurf'} येथील तुमचे बुकिंग (${p.reference || '-'}) रद्द केले गेले आहे.`,
    membershipRenewal: (p) =>
      `नमस्कार ${p.customerName}, ${p.businessName || 'MyTurf'} येथील तुमचे टर्फ सदस्यत्व ${formatDate(p.date || new Date(), 'mr')} रोजी नूतनीकरणासाठी देय आहे. तुमचा नियमित स्लॉट कायम ठेवण्यासाठी संपर्क साधा.`,
    eventQuotation: (p) =>
      `नमस्कार ${p.customerName}, ${p.businessName || 'MyTurf'} शी संपर्क साधल्याबद्दल धन्यवाद. ${formatDate(p.date || new Date(), 'mr')} रोजीच्या कार्यक्रमासाठी अंदाजे दरपत्रक ${formatCurrency(p.amount, 'mr')} आहे.`,
  },
  hi: {
    bookingConfirmation: (p) =>
      `नमस्ते ${p.customerName}, ${p.businessName || 'MyTurf'}${p.groundName ? ` (${p.groundName})` : ''} में ${formatDate(p.date || new Date(), 'hi')} को ${p.timeSlot || ''} के लिए आपकी बुकिंग कन्फर्म हो गई है। संदर्भ: ${p.reference || '-'}। राशि: ${formatCurrency(p.amount, 'hi')}।`,
    paymentReminder: (p) =>
      `नमस्ते ${p.customerName}, ${p.businessName || 'MyTurf'} की ओर से अनुस्मारक: आपकी बुकिंग (${p.reference || '-'}) के लिए ${formatCurrency(p.amount, 'hi')} बकाया है। कृपया आने से पहले भुगतान पूरा करें।`,
    cancellation: (p) =>
      `नमस्ते ${p.customerName}, ${p.businessName || 'MyTurf'} में आपकी बुकिंग (${p.reference || '-'}) रद्द कर दी गई है।`,
    membershipRenewal: (p) =>
      `नमस्ते ${p.customerName}, ${p.businessName || 'MyTurf'} में आपकी टर्फ सदस्यता ${formatDate(p.date || new Date(), 'hi')} को नवीनीकरण के लिए देय है। अपना नियमित स्लॉट बनाए रखने के लिए संपर्क करें।`,
    eventQuotation: (p) =>
      `नमस्ते ${p.customerName}, ${p.businessName || 'MyTurf'} से संपर्क करने के लिए धन्यवाद। ${formatDate(p.date || new Date(), 'hi')} के आयोजन के लिए अनुमानित कोटेशन ${formatCurrency(p.amount, 'hi')} है।`,
  },
}

/**
 * Generates an outgoing customer communication message in the explicitly chosen
 * customer communication language, independent of staff UI language.
 */
export function buildCustomerMessage(
  template: CommTemplateKey,
  customerLang: AppLanguage,
  params: CommParams
): string {
  return TEMPLATES[customerLang][template](params)
}
