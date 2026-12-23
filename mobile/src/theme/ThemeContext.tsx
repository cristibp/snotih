import React, { createContext, useContext, useEffect, useState } from 'react';
import AsyncStorage, { readStoredValue } from '../services/storage';
import { ThemeColors, blackColors, lightColors } from './colors';

export type ThemeMode = 'light' | 'black';

export const THEME_STORAGE_KEY = '@snotih_app_theme';

interface ThemeContextType {
  theme: ThemeMode;
  isBlack: boolean;
  colors: ThemeColors;
  toggleTheme: () => void;
  setTheme: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextType>({
  theme: 'light',
  isBlack: false,
  colors: lightColors,
  toggleTheme: () => {},
  setTheme: () => {},
});

// Restore the web theme before the first frame; native loads it asynchronously.
function getInitialTheme(): ThemeMode {
  return readStoredValue(THEME_STORAGE_KEY) === 'black' ? 'black' : 'light';
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeMode>(getInitialTheme);

  // Load persisted theme on mount (for native mobile via AsyncStorage)
  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        const storedTheme = await AsyncStorage.getItem(THEME_STORAGE_KEY);
        if (isMounted && (storedTheme === 'light' || storedTheme === 'black')) {
          setThemeState(storedTheme);
        }
      } catch (err) {
        console.warn('Failed to load theme from storage:', err);
      }
    })();
    return () => {
      isMounted = false;
    };
  }, []);

  const setTheme = (newTheme: ThemeMode) => {
    setThemeState(newTheme);
    AsyncStorage.setItem(THEME_STORAGE_KEY, newTheme).catch((err) => {
      console.warn('Failed to save theme to AsyncStorage:', err);
    });
  };

  const toggleTheme = () => {
    const nextTheme: ThemeMode = theme === 'light' ? 'black' : 'light';
    setTheme(nextTheme);
  };

  const isBlack = theme === 'black';
  const colors = isBlack ? blackColors : lightColors;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.style.backgroundColor = colors.background;
    if (document.body) {
      document.body.style.backgroundColor = colors.nav;
    }
  }, [colors.background, colors.nav]);

  return (
    <ThemeContext.Provider value={{ theme, isBlack, colors, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
