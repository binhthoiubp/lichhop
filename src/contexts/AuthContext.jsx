import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from '../services/firebase';
import { apiRequest } from '../services/apiClient';

const AuthContext = createContext(null);

export const ROLE_LABELS = {
  admin: 'Quản trị hệ thống',
  office_leader: 'Lãnh đạo Văn phòng',
  office_staff: 'Chuyên viên Văn phòng',
  unit_user: 'Đơn vị trực thuộc',
  internal_delegate: 'Đại biểu nội bộ',
};

export function AuthProvider({ children }) {
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [logoutReason, setLogoutReason] = useState('');
  // 'loading' | 'unauthenticated' | 'no_profile' | 'inactive' | 'need_2fa_setup' | 'need_2fa_verify' | 'authenticated'
  const [authStatus, setAuthStatus] = useState('loading');

  const evaluateSession = useCallback(async (fbUser) => {
    if (!fbUser) {
      setFirebaseUser(null);
      setProfile(null);
      setAuthStatus('unauthenticated');
      return;
    }

    setFirebaseUser(fbUser);
    try {
      const tokenRes = await fbUser.getIdTokenResult();
      const currentAuthTime = Number(tokenRes.claims.auth_time || 0);

      const userSnap = await getDoc(doc(db, 'users', fbUser.uid));
      if (!userSnap.exists()) {
        setProfile(null);
        setAuthStatus('no_profile');
        return;
      }

      const userData = { uid: fbUser.uid, ...userSnap.data() };
      setProfile(userData);

      if (!userData.isActive) {
        setAuthStatus('inactive');
        return;
      }

      if (!userData.twoFactorEnabled) {
        setAuthStatus('need_2fa_setup');
        return;
      }

      const sessSnap = await getDoc(doc(db, 'user_2fa_sessions', fbUser.uid));
      const sess = sessSnap.exists() ? sessSnap.data() : null;
      const expiresMs = sess?.expiresAt?.toMillis ? sess.expiresAt.toMillis() : 0;

      if (!sess || sess.authTime !== currentAuthTime || expiresMs <= Date.now()) {
        setAuthStatus('need_2fa_verify');
        return;
      }

      setAuthStatus('authenticated');
    } catch (err) {
      console.error('[AuthContext]', err);
      setAuthStatus('need_2fa_verify');
    }
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured) {
      setAuthStatus('unauthenticated');
      return () => {};
    }
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      evaluateSession(fbUser);
    });
    return () => unsub();
  }, [evaluateSession]);

  const refreshSession = useCallback(async () => {
    if (auth.currentUser) {
      await evaluateSession(auth.currentUser);
    }
  }, [evaluateSession]);

  const logout = useCallback(async (reason = 'manual') => {
    try {
      if (auth.currentUser) {
        await apiRequest('/api/auth/session-logout', { method: 'POST', body: {} });
      }
    } catch {
      // bỏ qua nếu token đã hết hạn
    }
    await signOut(auth);
    setFirebaseUser(null);
    setProfile(null);
    setLogoutReason(reason === 'idle_timeout' ? 'Phiên làm việc đã tự động khóa sau 15 phút không hoạt động để bảo mật.' : '');
    setAuthStatus('unauthenticated');
  }, []);

  const role = profile?.role || null;
  const value = {
    firebaseUser,
    profile,
    authStatus,
    logoutReason,
    clearLogoutReason: () => setLogoutReason(''),
    role,
    isAdmin: role === 'admin',
    isOfficeLeader: role === 'office_leader',
    isLeaderOrAdmin: role === 'admin' || role === 'office_leader',
    isOffice: role === 'admin' || role === 'office_leader' || role === 'office_staff',
    isUnitUser: role === 'unit_user',
    isInternalDelegate: role === 'internal_delegate',
    refreshSession,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth phải được gọi bên trong AuthProvider');
  return ctx;
}
