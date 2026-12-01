export type Locale = 'th' | 'en';

export function t(lang: Locale, th: string, en: string): string {
  return lang === 'th' ? th : en;
}

export function planTagline(slug: string, fallback: string, lang: Locale): string {
  if (lang === 'en') return fallback;
  const map: Record<string, string> = {
    free: 'เริ่มต้นฟรีพร้อมคอนเทนเนอร์แยกส่วนและ SSL อัตโนมัติ',
    starter: 'สำหรับเว็บไซต์ธุรกิจขนาดเล็กและโปรเจกต์ PHP 8.2/8.3',
    business: 'รองรับหลายเว็บไซต์ ฐานข้อมูล และสำรองข้อมูลอัตโนมัติ',
    premium: 'ประสิทธิภาพสูงสุด 50 GB NVMe สำหรับระบบโปรดักชันขนาดใหญ่',
  };
  return map[slug] || fallback;
}

export function translateDomainReason(reason: string, available: boolean, lang: Locale): string {
  if (lang === 'en') return reason;
  if (available) {
    return 'พร้อมใช้งาน — ไม่พบ NS/A หลักที่ใช้งานอยู่ สามารถเชื่อมต่อได้ทันที';
  }
  if (reason.toLowerCase().includes('hosted') || reason.toLowerCase().includes('registered')) {
    return 'โดเมนนี้มีผู้ใช้งานอยู่แล้วหรือเชื่อมต่ออยู่ในระบบ';
  }
  return 'พบ DNS Record บนเครือข่ายภายนอก (สามารถเชื่อมต่อเป็น External Domain ได้)';
}
