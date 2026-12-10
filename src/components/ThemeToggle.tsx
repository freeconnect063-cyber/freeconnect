import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useI18n } from '../services/i18n';
import { useTheme } from '../services/theme';

interface ThemeToggleProps {
  onThemeChange?: (next: 'light' | 'dark') => void;
  showLabel?: boolean;
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({
  onThemeChange,
  showLabel = false,
}) => {
  const { theme, setTheme } = useTheme();
  const { t } = useI18n();
  const next = theme === 'dark' ? 'light' : 'dark';
  const label = next === 'dark' ? t('themeDark') : t('themeLight');

  const handleClick = () => {
    setTheme(next);
    onThemeChange?.(next);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={label}
      title={label}
      className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
    >
      {theme === 'dark' ? (
        <Sun className="h-4 w-4 text-amber-400" />
      ) : (
        <Moon className="h-4 w-4 text-slate-700" />
      )}
      {showLabel && <span>{label}</span>}
    </button>
  );
};
