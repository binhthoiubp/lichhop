import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

export const isFirebaseConfigured = Boolean(
  import.meta.env.VITE_LOCAL_SANDBOX === 'true' ||
    (firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.authDomain)
);

const app = initializeApp(
  isFirebaseConfigured
    ? firebaseConfig
    : {
        apiKey: 'demo-placeholder',
        authDomain: 'demo-placeholder.firebaseapp.com',
        projectId: 'demo-placeholder',
        appId: '1:000:web:000',
      }
);

export const auth = getAuth(app);
export const db = getFirestore(app);

export const DEFAULT_SYSTEM_SETTINGS = {
  parentOrgName: 'ỦY BAN NHÂN DÂN THÀNH PHỐ HỒ CHÍ MINH',
  orgName: 'ỦY BAN NHÂN DÂN PHƯỜNG BÌNH THỚI',
  localityName: 'Bình Thới',
  defaultAddress: 'số 270 Bình Thới, phường Bình Thới, Thành phố Hồ Chí Minh',
  invitationSymbol: 'GM-UBND',
  defaultWeeklyReceivers: [
    'Đảng ủy phường;',
    'TT. HĐND, UBND, UBMTTQVN phường;',
    'Các phòng, ban chuyên môn thuộc phường;',
    'Công an, Quân sự phường;',
    'Lưu: VT.',
  ],
  driveRootFolderId: '',
  attendanceWindowBeforeMin: 30,
  attendanceWindowAfterMin: 20,
};
