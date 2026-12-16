# Hệ thống Quản lý Lịch công tác tuần, Đăng ký Phòng họp, Xuất Giấy mời & Phòng họp Không giấy

Ứng dụng web serverless **chi phí 0 đồng** (không gắn thẻ tín dụng) thiết kế theo chuẩn chuyển đổi số hành chính công Việt Nam và thể thức văn bản **Nghị định 30/2020/NĐ-CP** (khởi tạo mẫu cho **ỦY BAN NHÂN DÂN PHƯỜNG BÌNH THỚI**, cấu hình động để nhân rộng toàn hệ thống).

## Công nghệ sử dụng (0 đồng)
- **Frontend:** React 18, Vite, Tailwind CSS, React Router, Lucide Icons
- **Xác thực & CSDL:** Firebase Spark Plan (Authentication, Cloud Firestore, Security Rules)
- **Serverless Backend:** Vercel Serverless Functions (`/api/*.js` — Node.js ESM)
- **Bảo mật 2 lớp (2FA):** Google Authenticator TOTP (`otpauth` + AES-256-GCM) khóa cứng tại tầng `firestore.rules`
- **Lưu trữ Tài liệu:** Google Drive API v3 (OAuth2 Refresh Token + Resumable Upload > 4.5MB + PDF.js nội bộ + Tự động thu hồi quyền chia sẻ khi đóng cuộc họp)
- **Xuất văn bản:** `docxtemplater` + `pizzip` + hậu xử lý XML `<w:vMerge/>` gộp ô dọc + `xlsx`

## Cài đặt & Chạy cục bộ
```bash
npm install
npm run generate:templates
cp .env.example .env
# Điền biến môi trường Firebase & Google Drive vào .env
node --env-file=.env scripts/seed-initial-data.mjs
npm run dev
```

## Kiểm thử nhanh
```bash
node scripts/verify-core-logic.mjs
node scripts/verify-docx-export.mjs
npm run build
```
