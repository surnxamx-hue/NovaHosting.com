import {
  Zap,
  HardDrive,
  Globe,
  ShieldCheck,
  Layers,
  Lock,
} from 'lucide-react';

export const DOCS = [
  { th: 'ชี้โดเมนมายัง NOVA', en: 'Point your domain to NOVA' },
  { th: 'ออก SSL ฟรี', en: 'Get a free SSL certificate' },
  { th: 'ย้ายเว็บจาก XAMPP', en: 'Migrate from XAMPP' },
  { th: 'จัดการพื้นที่ 652 GB', en: 'Manage your 652 GB space' },
];

export const FAQS = [
  {
    qTh: 'พื้นที่ 652 GB ใช้งานอย่างไร?',
    qEn: 'How does the 652 GB space work?',
    aTh: 'ทุกบัญชีใช้พื้นที่ NVMe รวมบนโหนดเดียว ไม่แบ่งแพ็กเกจ',
    aEn: 'All accounts share one NVMe pool on a single node, no tiers.',
  },
  {
    qTh: 'ระบบเลือกโหนดอย่างไร?',
    qEn: 'How is a node chosen?',
    aTh: 'ระบบเลือกโหนดที่พร้อมที่สุดและจองทรัพยากรให้อัตโนมัติ',
    aEn: 'The scheduler picks the healthiest node and reserves resources automatically.',
  },
  {
    qTh: 'Cloudflare Token ปลอดภัยไม?',
    qEn: 'Is my Cloudflare token safe?',
    aTh: 'เข้ารหัสฝั่งเซิร์ฟเวอร์ และไม่ถูกส่งมายังเบราว์เซอร์',
    aEn: 'It is encrypted server-side and never sent to the browser.',
  },
  {
    qTh: 'ติดตั้งเองบน XAMPP หรือ VPS ได้ไม?',
    qEn: 'Can I self-host on XAMPP or a VPS?',
    aTh: 'ได้ ดาวน์โหลดชุดติดตั้งได้จากหน้านี้',
    aEn: 'Yes, download the bundle from this page.',
  },
];

export const FEATURES = [
  { icon: Zap, th: 'เปิดใช้งานทันที', en: 'Instant Provisioning', dth: 'เลือกโหนดอัตโนมัติ สร้างเว็บพร้อม File Manager + MySQL ในไม่กี่วินาที', den: 'Auto node selection. Site + File Manager + MySQL ready in seconds.' },
  { icon: HardDrive, th: 'NVMe รวม 652 GB', en: 'Unified 652 GB NVMe', dth: 'พื้นที่เก็บข้อมูลรวมบนคลัสเตอร์ ไม่มีแพ็กเกจย่อยให้ปวดหัว', den: 'Shared cluster storage pool. No confusing tiers.' },
  { icon: Globe, th: 'Cloudflare DNS', en: 'Cloudflare DNS', dth: 'ซิงก์ Record อัตโนมัติ พร้อม SSL ฟรี', den: 'Automatic record sync with free SSL.' },
  { icon: ShieldCheck, th: 'แยกบัญชีปลอดภัย', en: 'Isolated Accounts', dth: 'ทุกบัญชีแยกขาด พร้อม Rollback อัตโนมัติ', den: 'Full isolation with automatic rollback protection.' },
  { icon: Layers, th: 'Multi-Node Ready', en: 'Multi-Node Ready', dth: 'ขยายโหนดได้ง่าย ระบบจัดสรรทรัพยากรอัตโนมัติ', den: 'Scale nodes easily with automatic resource scheduling.' },
  { icon: Lock, th: 'เข้ารหัส Token', en: 'Encrypted Tokens', dth: 'Cloudflare token เข้ารหัสฝั่งเซิร์ฟเวอร์ ไม่เคยส่งไปเบราว์เซอร์', den: 'Cloudflare tokens encrypted server-side, never exposed to browser.' },
];

export const PLANS = [
  {
    id: 'starter', th: 'Starter', en: 'Starter', priceTh: '0', priceEn: '0',
    periodTh: 'ฟรีตลอดชีพ', periodEn: 'Forever free',
    descTh: 'เหมาะสำหรับทดลองและโปรเจกต์ส่วนตัว', descEn: 'Perfect for experiments and personal projects',
    featuresTh: ['1 เว็บไซต์', 'พื้นที่จากคลัสเตอร์ NVMe', 'SSL ฟรี', 'File Manager + MySQL', 'Community support'],
    featuresEn: ['1 website', 'Cluster NVMe storage', 'Free SSL', 'File Manager + MySQL', 'Community support'],
    ctaTh: 'เริ่มฟรี', ctaEn: 'Start free', popular: false,
  },
  {
    id: 'pro', th: 'Pro', en: 'Pro', priceTh: '299', priceEn: '9',
    periodTh: 'บาท / เดือน', periodEn: 'USD / mo',
    descTh: 'สำหรับนักพัฒนาและเอเจนซี่เล็ก', descEn: 'For developers and small agencies',
    featuresTh: ['5 เว็บไซต์', 'ลำดับความสำคัญโหนดสูงขึ้น', 'Backup อัตโนมัติ', 'SSL ฟรี + Custom domain', 'Priority Discord support', 'Staging environment'],
    featuresEn: ['5 websites', 'Higher node priority', 'Automatic backups', 'Free SSL + Custom domain', 'Priority Discord support', 'Staging environment'],
    ctaTh: 'เลือก Pro', ctaEn: 'Choose Pro', popular: true,
  },
  {
    id: 'business', th: 'Business', en: 'Business', priceTh: '799', priceEn: '24',
    periodTh: 'บาท / เดือน', periodEn: 'USD / mo',
    descTh: 'ทีมและโปรเจกต์ที่ต้องการความเสถียรสูง', descEn: 'Teams and projects that need high reliability',
    featuresTh: ['ไม่จำกัดจำนวนเว็บไซต์', 'Dedicated resources hint', 'Daily backup + restore', 'Multi-user access', 'SLA 99.9%', 'Direct engineer support'],
    featuresEn: ['Unlimited websites', 'Dedicated resources hint', 'Daily backup + restore', 'Multi-user access', '99.9% SLA', 'Direct engineer support'],
    ctaTh: 'เลือก Business', ctaEn: 'Choose Business', popular: false,
  },
];

export const fadeUp = {
  hidden: { opacity: 0, y: 24 },
  visible: (i = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.5, delay: i * 0.08, ease: [0.22, 1, 0.36, 1] },
  }),
};

export const stagger = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.07 } },
};
