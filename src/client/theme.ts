export type ThemeMode = 'paper' | 'sepia' | 'dark' | 'oled';

export type ReaderFontSize = 'sm' | 'md' | 'lg' | 'xl';
export type ReaderFontFamily = 'serif' | 'sans';

export interface ThemeOption {
  id: ThemeMode;
  labelEn: string;
  labelFr: string;
  swatchBg: string;
  swatchInk: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'paper',
    labelEn: 'Broadsheet',
    labelFr: 'Journal',
    swatchBg: '#f8f5ee',
    swatchInk: '#141311',
  },
  {
    id: 'sepia',
    labelEn: 'Sepia',
    labelFr: 'Sépia',
    swatchBg: '#f3ead8',
    swatchInk: '#2b2118',
  },
  {
    id: 'dark',
    labelEn: 'Midnight',
    labelFr: 'Minuit',
    swatchBg: '#0d1117',
    swatchInk: '#efebe1',
  },
  {
    id: 'oled',
    labelEn: 'AMOLED',
    labelFr: 'AMOLED',
    swatchBg: '#000000',
    swatchInk: '#f5f2ea',
  },
];

export function loadInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'paper';
  const saved = localStorage.getItem('daily-signal-theme');
  if (saved === 'paper' || saved === 'sepia' || saved === 'dark' || saved === 'oled') {
    return saved;
  }
  if (saved === 'light') return 'paper';
  if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  return 'paper';
}

export function loadReaderPrefs(): { fontSize: ReaderFontSize; fontFamily: ReaderFontFamily } {
  if (typeof window === 'undefined') return { fontSize: 'md', fontFamily: 'serif' };
  const fs = localStorage.getItem('daily-signal-font-size');
  const ff = localStorage.getItem('daily-signal-font-family');
  return {
    fontSize: fs === 'sm' || fs === 'md' || fs === 'lg' || fs === 'xl' ? fs : 'md',
    fontFamily: ff === 'sans' ? 'sans' : 'serif',
  };
}
