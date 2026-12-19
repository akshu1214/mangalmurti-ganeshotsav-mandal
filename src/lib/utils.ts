import { clsx, type ClassValue } from 'clsx';
import { useEffect, useState } from 'react';
import { twMerge } from 'tailwind-merge';
import galleryAarti from '../assets/images/gallery_aarti_ceremony_1796965722438.jpg';
import galleryCultural from '../assets/images/gallery_cultural_stage_1796965723567.jpg';
import galleryVisarjan from '../assets/images/gallery_visarjan_procession_1796965722120.jpg';
import type { PaymentMethod } from '../types/mandal';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(safe);
}

export function formatNumber(n: number): string {
  const safe = Number.isFinite(n) ? n : 0;
  return new Intl.NumberFormat('en-IN').format(safe);
}

export function formatDate(isoOrYmd: string | undefined): string {
  if (!isoOrYmd) return '—';
  const ymd = isoOrYmd.includes('T') ? isoOrYmd.slice(0, 10) : isoOrYmd.trim();
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    return `${m[3]}/${m[2]}/${m[1]}`;
  }
  const date = new Date(isoOrYmd);
  if (Number.isNaN(date.getTime())) return isoOrYmd;
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDateTime(iso: string | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function todayYmd(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

export function numberToIndianWords(num: number): string {
  const amount = Math.floor(Math.abs(num));
  if (amount === 0) return 'Zero Rupees Only';

  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = [
    '',
    '',
    'Twenty',
    'Thirty',
    'Forty',
    'Fifty',
    'Sixty',
    'Seventy',
    'Eighty',
    'Ninety',
  ];

  const twoDigits = (n: number): string => {
    if (n < 20) return ones[n];
    return `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`;
  };

  const threeDigits = (n: number): string => {
    const h = Math.floor(n / 100);
    const rem = n % 100;
    if (h && rem) return `${ones[h]} Hundred ${twoDigits(rem)}`;
    if (h) return `${ones[h]} Hundred`;
    return twoDigits(rem);
  };

  const parts: string[] = [];
  const crore = Math.floor(amount / 10_000_000);
  const lakh = Math.floor((amount % 10_000_000) / 100_000);
  const thousand = Math.floor((amount % 100_000) / 1000);
  const rest = amount % 1000;

  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));

  return `${parts.join(' ')} Rupees Only`;
}

export function readFileAsDataUrl(file: File, maxBytes = 2 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > maxBytes) {
      reject(new Error(`File exceeds ${(maxBytes / (1024 * 1024)).toFixed(1)} MB limit.`));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Automatically resizes and compresses large mobile camera photos (4-15 MB)
 * to lightweight JPEG data URLs (~150-450 KB) before upload so average Android
 * and iPhone devices never lag, freeze, or fail size limits.
 * Non-image files (PDF, Excel, CSV, Word) fall back to standard readFileAsDataUrl.
 */
export async function compressImageToDataUrl(
  file: File,
  options: {
    maxDimension?: number;
    quality?: number;
    maxRawBytes?: number;
    maxOutputBytes?: number;
  } = {},
): Promise<string> {
  const {
    maxDimension = 1400,
    quality = 0.8,
    maxRawBytes = 15 * 1024 * 1024,
    maxOutputBytes = 1.6 * 1024 * 1024,
  } = options;

  const isRasterImage =
    /^image\/(jpeg|jpg|png|webp)$/i.test(file.type) ||
    /\.(jpe?g|png|webp)$/i.test(file.name);

  if (!isRasterImage) {
    return readFileAsDataUrl(file, Math.min(maxRawBytes, 4.2 * 1024 * 1024));
  }

  if (file.size > maxRawBytes) {
    throw new Error(`Image exceeds ${(maxRawBytes / (1024 * 1024)).toFixed(0)} MB limit.`);
  }

  // Already small enough — skip canvas work
  if (file.size <= 320 * 1024) {
    return readFileAsDataUrl(file, maxOutputBytes);
  }

  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return readFileAsDataUrl(file, maxOutputBytes);
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file.'));
      el.src = objectUrl;
    });

    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDimension / Math.max(naturalW, naturalH, 1));
    const targetW = Math.max(1, Math.round(naturalW * scale));
    const targetH = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return readFileAsDataUrl(file, maxOutputBytes);
    }

    // Fill warm white background so transparent PNGs convert cleanly to JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let q = quality;
    let dataUrl = canvas.toDataURL('image/jpeg', q);
    // Estimate decoded byte size from base64 length (~0.75x)
    while (dataUrl.length * 0.75 > maxOutputBytes && q > 0.45) {
      q = Math.max(0.45, q - 0.12);
      dataUrl = canvas.toDataURL('image/jpeg', q);
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function useDebouncedValue<T>(value: T, delayMs = 200): T {
  const [debounced, setDebounced] = useState<T>(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function isDesktopPointer(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

export const EARLIEST_MANDAL_YEAR = 2000;

export const PAYMENT_METHOD_OPTIONS: PaymentMethod[] = ['Cash', 'UPI', 'Bank Transfer', 'Cheque'];

export const DONATION_TYPE_OPTIONS: { value: string; labelEn: string; labelMr: string }[] = [
  { value: 'Monthly Member Donation', labelEn: 'Monthly Member Donation', labelMr: 'मासिक सभासद देणगी' },
  { value: 'Mandal General Fund', labelEn: 'General / Public Donation', labelMr: 'सामान्य निधी / देणगी' },
  { value: 'Sponsorship', labelEn: 'Sponsorship', labelMr: 'प्रायोजकत्व' },
  { value: 'Prasad & Annadan', labelEn: 'Prasad & Annadan', labelMr: 'प्रसाद व अन्नदान' },
  { value: 'Decoration & Pooja', labelEn: 'Decoration & Pooja', labelMr: 'सजावट व पूजा' },
  { value: 'Festival Seva', labelEn: 'Festival Seva', labelMr: 'उत्सव सेवा' },
  { value: 'Other', labelEn: 'Other', labelMr: 'इतर' },
];

export function getAllPastAndCurrentYears(
  extraYears: Array<number | string | undefined | null> = [],
  currentYear: number = new Date().getFullYear(),
  earliestYear: number = EARLIEST_MANDAL_YEAR,
): number[] {
  const validExtra = extraYears
    .map((y) => Number(y))
    .filter((y) => Number.isInteger(y) && y >= 1950 && y <= 2100);

  const minYear = Math.min(earliestYear, currentYear, ...validExtra);
  const maxYear = Math.max(currentYear, ...validExtra);

  const list: number[] = [];
  for (let yr = maxYear; yr >= minYear; yr -= 1) {
    list.push(yr);
  }
  return list;
}

export function useAutoCurrentYear(): number {
  const [year, setYear] = useState<number>(() => new Date().getFullYear());

  useEffect(() => {
    const syncYear = () => {
      const nowYear = new Date().getFullYear();
      setYear((prev) => (prev === nowYear ? prev : nowYear));
    };
    const timer = window.setInterval(syncYear, 60 * 60 * 1000);
    window.addEventListener('focus', syncYear);
    document.addEventListener('visibilitychange', syncYear);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', syncYear);
      document.removeEventListener('visibilitychange', syncYear);
    };
  }, []);

  return year;
}

export const ASSETS = {
  heroMandap: '/assets/aistudio/image_7490d123.png',
  emblem: '/assets/aistudio/image_2bda6895.png',
  aartiCeremony: galleryAarti,
  culturalStage: galleryCultural,
  visarjanStreet: galleryVisarjan,
} as const;

