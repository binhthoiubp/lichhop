import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db, DEFAULT_SYSTEM_SETTINGS } from '../services/firebase';
import { useAuth } from './AuthContext';

const SettingsContext = createContext(null);

export function SettingsProvider({ children }) {
  const { authStatus } = useAuth();
  const [settings, setSettings] = useState(DEFAULT_SYSTEM_SETTINGS);
  const [loading, setLoading] = useState(false);

  const loadSettings = useCallback(async () => {
    if (authStatus !== 'authenticated') return;
    setLoading(true);
    try {
      const snap = await getDoc(doc(db, 'system_settings', 'default'));
      if (snap.exists()) {
        setSettings({ ...DEFAULT_SYSTEM_SETTINGS, ...snap.data() });
      }
    } catch (err) {
      console.error('[SettingsContext]', err);
    } finally {
      setLoading(false);
    }
  }, [authStatus]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  return (
    <SettingsContext.Provider value={{ settings, setSettings, loading, reloadSettings: loadSettings }}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings phải được gọi bên trong SettingsProvider');
  return ctx;
}
