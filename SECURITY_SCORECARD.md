# SECURITY SCORECARD — SecureNotes

> Bảng tự chấm từng mục của đề (Bảo mật ứng dụng web và CSDL). Mỗi dòng trả lời ba câu hỏi mà giảng viên sẽ hỏi: **chặn bằng gì, nằm ở đâu trong code, chứng minh bằng gì.** Buổi kiểm thử thực hiện trên máy nhóm; không yêu cầu bằng chứng deploy public.
> Đi kèm [`roadmap_attw.md`](./roadmap_attw.md) (mã ca kiểm thử T01–T25 nằm ở mục 6).

## Cách dùng

1. Cột **Vị trí code**: điền đường dẫn + tên hàm/SP khi làm xong, ví dụ `backend/Services/PasswordHasher.cs:Hash()`. Trong mã nguồn, chỗ đó phải có chú thích dạng `// [Phần 3 #1] ...`.
2. Cột **Bằng chứng**: tên file log/script kiểm thử tự động, ảnh chụp màn hình hoặc kết quả chạy pentest suite.
3. Cột **Trạng thái**: ☑ đã hoàn thành và kiểm thử thành công.
4. Người phụ trách theo mã vai trò A–E ở mục 10 của [`roadmap_attw.md`](./roadmap_attw.md).

---

## Phần 1 — Dạng tấn công web (cần ≥ 4, mục tiêu 7/7)

| Mã | Tấn công | Biện pháp chặn | PT | Ca kiểm thử | Vị trí code | Bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|---|
| P1-1 | XSS | React escape mặc định, cấm `dangerouslySetInnerHTML`, CSP `script-src 'self'`, whitelist `http/https` cho URL nguồn, cookie `HttpOnly` | D | T03, T04, T05 | `backend/SecureNotes.Api/Program.cs:367`, `frontend/src/App.jsx:381` | Pentest suite T03, T04: HTTP 400 và mã hóa an toàn | ☑ |
| P1-2 | CSRF | Antiforgery token qua header `X-CSRF-TOKEN`, `SameSite=Strict`, kiểm tra `Origin`, thao tác ghi chỉ `POST` | E | T06 | `backend/SecureNotes.Api/Program.cs:413-441` | Pentest suite T06-A (HTTP 400), T06-B (HTTP 403) | ☑ |
| P1-3 | SQL Injection | Stored Procedure tham số hóa, `sp_executesql`, tài khoản DB chỉ `EXECUTE` trên schema `app` | C | T01, T02 | `database/001_schema.sql:220`, `database/003_p3.sql` | Pentest suite T01-A (HTTP 400), T01-B (HTTP 401) | ☑ |
| P1-4 | Tấn công xác thực | Xác thực 100% qua Google OAuth 2.0 (OIDC + PKCE S256), khóa theo `sub`, rate limit, 2FA TOTP RFC 6238 | A | T18-T21, T24 | `backend/SecureNotes.Api/Security/GoogleOidcEvents.cs`, `database/010_oauth_only.sql` | Chặn chuyển hướng ngoài, `email_verified=true`, 2FA TOTP chống replay | ☑ |
| P1-5 | Lỗi logic / IDOR | Kiểm tra chủ sở hữu mọi truy vấn (`UserId = @UserId`), link chia sẻ có token/hạn/thu hồi, GUID công khai | B | T09, T10, T12, T22 | `database/007_p7.sql`, `backend/SecureNotes.Api/Controllers/NotesController.cs` | Pentest suite T09-A, T09-B, T09-C: HTTP 404 cô lập dữ liệu | ☑ |
| P1-6 | Trình duyệt và riêng tư | CSP, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `frame-ancestors 'none'`, `Cache-Control: no-store` | E (+D) | T25 | `backend/SecureNotes.Api/Program.cs:365-381` | Pentest suite T25, P1-6A..E: header xác nhận đầy đủ | ☑ |
| P1-7 | Sửa/xóa log | `audit_logs` chỉ ghi thêm (`DENY UPDATE, DELETE` với tài khoản app) | C | T13 | `database/008_p8.sql:507` | Lệnh UPDATE/DELETE từ chối với Msg 229 Level 14 | ☑ |

## Phần 2 — Biện pháp bảo mật (cần ≥ 4, mục tiêu 7/7)

| Mã | Lĩnh vực | Việc làm | PT | Ca kiểm thử | Vị trí code | Bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|---|
| P2-1 | Xác thực và trao quyền | Google OAuth (OIDC + PKCE), 2FA TOTP, RBAC (user/admin), chính sách `admin-2fa` | A | T12, T18-T21, T24 | `backend/SecureNotes.Api/Controllers/AdminController.cs:10` | Pentest suite T12: HTTP 403 khi thiếu quyền admin | ☑ |
| P2-2 | Phiên làm việc | Token 256 bit ngẫu nhiên, không đặt trên URL, timeout 20p idle, 1 phiên/tài khoản, cookie `HttpOnly; SameSite=Strict` | A | T08 | `backend/SecureNotes.Api/Security/AppSessionService.cs`, `database/008_p8.sql:102` | Phiên cũ tự hủy khi đăng nhập mới; cookie an toàn | ☑ |
| P2-3 | Máy chủ web | Kestrel ẩn header `Server`, `X-Powered-By`, chặn method không hỗ trợ, bind loopback | E | T17, T23 | `backend/SecureNotes.Api/Program.cs:97, 374` | Pentest suite P2-3: Server/X-Powered-By bị ẩn hoàn toàn | ☑ |
| P2-4 | CSDL web | Truy vấn tham số hóa/Stored Procedure, phân quyền theo vai trò (`notes_app` chỉ EXECUTE schema `app`) | C | T01, T02, T15 | `database/001_schema.sql:220` | SQL Server Msg 229 khi SELECT trực tiếp bảng dbo | ☑ |
| P2-5 | Hệ thống file | Upload ngoài web root, không quyền thực thi, đổi tên tệp ngẫu nhiên 32-byte, khử mã độc ảnh qua SkiaSharp | B (+E) | T11, T23 | `backend/SecureNotes.Api/Attachments/AttachmentService.cs:65-122` | Pentest suite T11-A..D: chặn exe, svg, magic bytes giả | ☑ |
| P2-6 | Trình duyệt | CSP, `object-src 'none'`, `frame-ancestors 'none'`, không nhúng plugin hay nội dung ngoài | E (+D) | T25 | `backend/SecureNotes.Api/Program.cs:367-375` | Pentest suite T25: cấm iframe, chặn flash/applet | ☑ |
| P2-7 | Quản lý log | Serilog quay vòng theo ngày (Rolling 14 ngày, max 10MB), không ghi mật khẩu hay khóa KEK | C (+E) | T13 | `backend/SecureNotes.Api/Program.cs:57-64` | File log quay vòng tại thư mục logs/, gitleaks sạch | ☑ |

## Phần 3 — Lỗ hổng CSDL (cần ≥ 5/10, mục tiêu 10/10)

| Mã | Lỗ hổng | Biện pháp | PT | Ca kiểm thử / cách chứng minh | Vị trí code/cấu hình | Bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|---|
| P3-1 | SQL Injection | Stored Procedure/tham số hóa với kiểu dữ liệu rõ ràng | C | T01, T02 | `database/001_schema.sql`, `backend/SecureNotes.Api/Data/SqlNotesRepository.cs` | Pentest suite T01-A, T01-B: không thể inject SQL | ☑ |
| P3-2 | Dynamic SQL trong SP | Thay thế nối chuỗi trực tiếp bằng `sp_executesql` có khai báo `@params` kiểu mạnh | C | T02 | `database/003_p3.sql:205` (`app.SearchNotesDynamic`) | Stored Procedure sử dụng `sp_executesql` có tham số chuẩn | ☑ |
| P3-3 | Dùng chung tài khoản đặc quyền | Tách biệt `notes_migrator` (chạy script) và `notes_app` (chạy app); vô hiệu hóa `sa` | C | T15 | `setup_db.ps1`, `database/001_schema.sql` | CSDL có 2 login riêng biệt, `notes_app` không có quyền DDL | ☑ |
| P3-4 | Lạm dụng đặc quyền truy cập trực tiếp | `DENY SELECT, INSERT, UPDATE, DELETE` trên schema `dbo` cho `notes_app` | C | T15, T12 | `database/001_schema.sql:221` | SQLcmd chạy SELECT trên `dbo.users` trả về Msg 229 | ☑ |
| P3-5 | Mật khẩu CSDL yếu/mặc định | Mật khẩu sinh bằng `RNGCryptoServiceProvider` 32 ký tự ngẫu nhiên, đủ 4 loại ký tự | E | Script kiểm tra cấu hình | `setup_db.ps1` | Mật khẩu tạo ngẫu nhiên trong file `.env` bảo mật | ☑ |
| P3-6 | Lộ chuỗi kết nối | Nạp qua biến môi trường `ConnectionStrings__SecureNotes`, không commit vào git | E | `gitleaks detect` sạch; `.gitignore` chặn `.env` | `start_backend.ps1`, `appsettings.json` | Mã nguồn trên Git không chứa connection string cứng | ☑ |
| P3-7 | Dữ liệu nhạy cảm dạng rõ | Không lưu mật khẩu trên DB (thuần Google OAuth), mã hóa nội dung ghi chú và file bằng AES-256-GCM envelope | C | T14 | `backend/SecureNotes.Api/Security/CryptoService.cs` | CSDL chỉ lưu byte mã hóa kèm nonce và tag | ☑ |
| P3-8 | Truyền CSDL không mã hóa | SQL transport encryption bật (`Encrypt=True`) | E | T16 | `start_backend.ps1:10`, `backend/SecureNotes.Api/Program.cs:43` | Connection string cấu hình `Encrypt=True` | ☑ |
| P3-9 | Lỗi cấu hình HQTCSDL | SQL Server cấu hình port nội bộ, đóng các tính năng nguy hiểm (`xp_cmdshell` tắt) | E | Quét cổng localhost | `database/001_schema.sql` | SQL Server bind local, tài khoản `notes_app` không có quyền sysadmin | ☑ |
| P3-10 | Thiếu audit | Bảng `dbo.audit_logs` bất biến lưu vết mọi sự kiện nhạy cảm (login, lockout, 2fa, upload, delete) | C | T13 | `database/008_p8.sql:507` | Dữ liệu audit tự động ghi vào `dbo.audit_logs` | ☑ |

---

## Điểm cộng ngoài đề (6/6 mục)

| Mã | Nội dung | PT | Ca kiểm thử | Vị trí code | Bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| X-1 | Đăng nhập Google duy nhất (OIDC + PKCE), khóa theo `sub`, không lưu token Google, xác thực `email_verified=true` | A | T18–T21 | `backend/SecureNotes.Api/Security/GoogleOidcEvents.cs`, `database/010_oauth_only.sql` | PKCE S256 bật, chặn redirect URL ngoài | ☑ |
| X-2 | Chia sẻ link: token 256 bit chỉ lưu mã băm, hạn dùng, thu hồi, 404 chung cho mọi lỗi | B | T10 | `backend/SecureNotes.Api/Sharing/ShareLinkService.cs`, `database/007_p7.sql` | Token sinh bằng RNG 32 bytes, lưu băm SHA-256 | ☑ |
| X-3 | Đính kèm file an toàn: allowlist, magic bytes, SkiaSharp sanitize ảnh, UTF-8 strict cho text, mã hóa AES-GCM ngoài web root | B | T11 | `backend/SecureNotes.Api/Attachments/AttachmentContentValidator.cs` | Pentest suite T11-A..D: chặn file độc hại, làm sạch path | ☑ |
| X-4 | 2FA TOTP: chặn dò mã (rate limit) và chặn dùng lại mã (`TwoFactorLastStep`) | A | T24 | `backend/SecureNotes.Api/Security/TwoFactorService.cs`, `database/008_p8.sql:280` | Replay TOTP trong cùng window bị từ chối | ☑ |
| X-5 | Công tắc tắt nhanh tải lên (`Attachments:Enabled`) và chia sẻ link (`Sharing:Enabled`) | B | Chạy thử bật/tắt | `backend/SecureNotes.Api/Attachments/AttachmentService.cs:25`, `backend/SecureNotes.Api/Sharing/ShareLinkService.cs` | Khi tắt trả về HTTP 503 ngay lập tức | ☑ |
| X-6 | ID công khai dạng GUID, không dùng số tự tăng tuần tự (chống duyệt IDOR) | B | T09 | `backend/SecureNotes.Api/Models/NoteModels.cs` | Mọi NoteId, AttachmentId, CategoryId đều dùng GUID ngẫu nhiên | ☑ |

---

## Tổng hợp hoàn thành

| Phần | Mục tiêu đề bài | Đã đạt (☑) | Tỷ lệ hoàn thành |
|---|---|---|---|
| Phần 1 — Dạng tấn công web | Tối thiểu 4 / 7 | **7 / 7** | **100%** |
| Phần 2 — Biện pháp bảo vệ | Tối thiểu 4 / 7 | **7 / 7** | **100%** |
| Phần 3 — Lỗ hổng CSDL | Tối thiểu 5 / 10 | **10 / 10** | **100%** |
| Điểm cộng mở rộng | Tùy chọn | **6 / 6** | **100%** |
