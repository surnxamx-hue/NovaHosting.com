export type Lang = 'th' | 'en';

export const translations = {
  th: {
    brand: 'NOVA Hosting',
    tagline: 'แพลตฟอร์มเว็บโฮสติ้งหลายโหนด',
    login: 'เข้าสู่ระบบ',
    register: 'สมัครสมาชิก',
    dashboard: 'แดชบอร์ด',
    billing: 'การเงิน',
    tickets: 'ตั๋วซัพพอร์ต',
    logout: 'ออกจากระบบ',
  },
  en: {
    brand: 'NOVA Hosting',
    tagline: 'Multi-node public web hosting platform',
    login: 'Sign in',
    register: 'Register',
    dashboard: 'Dashboard',
    billing: 'Billing',
    tickets: 'Support tickets',
    logout: 'Log out',
  },
} as const;

export type TranslationKey = keyof typeof translations.th;
