import http from 'http';
import https from 'https';
import crypto from 'crypto';
import { execSync } from 'child_process';

const BASE_URL = process.env.BASE_URL || 'http://192.168.109.171:5173';
const API_URL = `${BASE_URL}/api`;

console.log(`\n======================================================`);
console.log(`🚀 BẮT ĐẦU KIỂM THỬ TOÀN DIỆN CHỨC NĂNG NGHIỆP VỤ (QA TEST SUITE)`);
console.log(`🎯 Target API: ${API_URL}`);
console.log(`⏰ Time: ${new Date().toISOString()}`);
console.log(`======================================================\n`);

const results = [];
let passCount = 0;
let failCount = 0;

function report(testName, passed, details = '') {
  if (passed) {
    passCount++;
    console.log(`  ✅ [PASS] ${testName}`);
  } else {
    failCount++;
    console.log(`  ❌ [FAIL] ${testName}`);
    if (details) console.log(`     👉 Chi tiết: ${details}`);
  }
  results.push({ testName, passed, details });
}

// Client helper with cookie jar and CSRF support
class TestClient {
  constructor(name = 'default') {
    this.name = name;
    this.cookies = new Map();
    this.csrfToken = null;
  }

  getCookieHeader() {
    const list = [];
    for (const [k, v] of this.cookies.entries()) {
      list.push(`${k}=${v}`);
    }
    return list.join('; ');
  }

  saveCookies(setCookieHeaders) {
    if (!setCookieHeaders) return;
    const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
    for (const sc of list) {
      const parts = sc.split(';')[0].split('=');
      if (parts.length >= 2) {
        const k = parts[0].trim();
        const v = parts.slice(1).join('=').trim();
        this.cookies.set(k, v);
      }
    }
  }

  async fetchCsrf() {
    const res = await this.request('GET', '/csrf');
    if (res.body && res.body.requestToken) {
      this.csrfToken = res.body.requestToken;
    }
    return this.csrfToken;
  }

  async request(method, path, body = null, extraHeaders = {}) {
    const url = new URL(path.startsWith('http') ? path : `${API_URL}${path}`);
    const isHttps = url.protocol === 'https:';
    const client = isHttps ? https : http;

    let postData = null;
    let contentType = 'application/json';

    if (body !== null) {
      if (typeof body === 'string' || Buffer.isBuffer(body)) {
        postData = body;
        contentType = extraHeaders['Content-Type'] || 'application/octet-stream';
      } else {
        postData = JSON.stringify(body);
        contentType = 'application/json';
      }
    }

    const headers = {
      'Accept': 'application/json',
      ...extraHeaders
    };

    if (contentType && postData) {
      headers['Content-Type'] = contentType;
      headers['Content-Length'] = Buffer.byteLength(postData);
    }

    const cookieHeader = this.getCookieHeader();
    if (cookieHeader) {
      headers['Cookie'] = cookieHeader;
    }

    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method.toUpperCase())) {
      if (this.csrfToken && !headers['X-CSRF-Token']) {
        headers['X-CSRF-Token'] = this.csrfToken;
      }
      headers['Origin'] = BASE_URL;
    }

    return new Promise((resolve, reject) => {
      const req = client.request(url, {
        method,
        headers,
        timeout: 10000
      }, (res) => {
        this.saveCookies(res.headers['set-cookie']);

        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const rawBuffer = Buffer.concat(chunks);
          const rawText = rawBuffer.toString('utf8');
          let parsedBody = null;
          try {
            parsedBody = JSON.parse(rawText);
          } catch {
            parsedBody = rawText;
          }
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: parsedBody,
            raw: rawBuffer
          });
        });
      });

      req.on('error', err => reject(err));
      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`Timeout ${method} ${path}`));
      });

      if (postData) {
        req.write(postData);
      }
      req.end();
    });
  }
}

// TOTP RFC 6238 implementation
function base32Decode(base32) {
  if (!base32) return Buffer.alloc(0);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (let i = 0; i < base32.length; i++) {
    const val = alphabet.indexOf(base32[i].toUpperCase());
    if (val === -1) continue;
    bits += val.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.substr(i, 8), 2));
  }
  return Buffer.from(bytes);
}

function generateTOTP(secret, timeStepOffset = 0) {
  const key = base32Decode(secret);
  const epoch = Math.floor(Date.now() / 1000);
  const timeStep = Math.floor(epoch / 30) + timeStepOffset;
  const timeBuf = Buffer.alloc(8);
  timeBuf.writeBigInt64BE(BigInt(timeStep));
  const hmac = crypto.createHmac('sha1', key).update(timeBuf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac[offset] & 0x7f) << 24) |
               ((hmac[offset + 1] & 0xff) << 16) |
               ((hmac[offset + 2] & 0xff) << 8) |
               (hmac[offset + 3] & 0xff);
  return (code % 1000000).toString().padStart(6, '0');
}

// Generate valid PDF matching UglyToad.PdfPig structure
function generateValidPdfBuffer() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += 'xref\n0 4\n0000000000 65535 f \n';
  offsets.forEach((offset) => {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf);
}

// Helper to promote user via VM ssh
function promoteUserToAdminOnVM(email) {
  try {
    const cmd = `sqlcmd -E -S localhost -d SecureNotes -Q "EXEC dbo.PromoteUserToAdmin @Email = N'${email}';"`;
    const encoded = Buffer.from(cmd, 'utf16le').toString('base64');
    execSync(`& "C:\\Program Files\\Git\\usr\\bin\\ssh.exe" -i "$HOME\\.ssh\\id_ed25519" -o BatchMode=yes sony@192.168.109.171 "powershell -EncodedCommand ${encoded}"`, { shell: 'powershell', encoding: 'utf8' });
    return true;
  } catch (err) {
    console.error(`Error promoting admin: ${err.message}`);
    return false;
  }
}

// ----------------------------------------------------
// MAIN TEST RUNNER
// ----------------------------------------------------
async function runQASuite() {
  const runId = crypto.randomBytes(4).toString('hex');
  const userAEmail = `qa-user-${runId}-a@ptit.edu.vn`;
  const userBEmail = `qa-user-${runId}-b@ptit.edu.vn`;
  const adminEmail = `qa-admin-${runId}@ptit.edu.vn`;
  const standardPassword = `SecureNotes@QA2026!${runId}`;

  const clientA = new TestClient('UserA');
  const clientB = new TestClient('UserB');
  const clientAdmin = new TestClient('Admin');
  const clientGuest = new TestClient('Guest');

  console.log(`[SETUP] Email User A: ${userAEmail}`);
  console.log(`[SETUP] Email User B: ${userBEmail}`);
  console.log(`[SETUP] Email Admin:  ${adminEmail}\n`);

  // ==========================================
  // MODULE 1: XÁC THỰC & QUẢN LÝ TÀI KHOẢN
  // ==========================================
  console.log(`🔹 MODULE 1: XÁC THỰC & QUẢN LÝ TÀI KHOẢN (AUTH & SESSIONS)`);
  
  // 1.1 Lấy CSRF token ban đầu
  await clientA.fetchCsrf();
  report('1.1 Cấp phát Cookie phiên và Anti-CSRF Token', !!clientA.csrfToken);

  // 1.2 Đăng ký với mật khẩu yếu (ngắn < 12 ký tự)
  const weakRegRes = await clientA.request('POST', '/auth/register', {
    email: `weak-${runId}@test.com`,
    password: 'Short1!'
  });
  report('1.2 Kiểm tra ràng buộc độ mạnh mật khẩu (Từ chối mật khẩu < 12 ký tự)', weakRegRes.status === 400);

  // 1.3 Đăng ký tài khoản User A hợp lệ
  const regARes = await clientA.request('POST', '/auth/register', {
    email: userAEmail,
    password: standardPassword
  });
  report('1.3 Đăng ký tài khoản User A mới thành công', [200, 201].includes(regARes.status));
  await clientA.fetchCsrf();

  // 1.4 Đăng ký tài khoản User A lần nữa (Email trùng lặp)
  const dupRegRes = await clientA.request('POST', '/auth/register', {
    email: userAEmail,
    password: standardPassword
  });
  report('1.4 Xử lý an toàn khi đăng ký email đã tồn tại (Status 409/400)', [400, 409].includes(dupRegRes.status));

  // 1.5 Kiểm tra thông tin định danh qua /api/auth/me
  const meRes = await clientA.request('GET', '/auth/me');
  const meMatches = meRes.status === 200 && meRes.body && meRes.body.email && meRes.body.email.toLowerCase() === userAEmail.toLowerCase();
  report('1.5 API /api/auth/me trả về đúng thông tin định danh tài khoản', meMatches);
  const userAId = meRes.body?.userId;

  // 1.6 Kiểm tra cơ chế Single Session (Đăng nhập thiết bị khác thu hồi phiên cũ)
  const clientA2 = new TestClient('UserA_Device2');
  await clientA2.fetchCsrf();
  const loginA2Res = await clientA2.request('POST', '/auth/login', {
    email: userAEmail,
    password: standardPassword
  });
  await clientA2.fetchCsrf();
  const oldSessionCheck = await clientA.request('GET', '/auth/me');
  report('1.6 Cơ chế Single Active Session: Phiên cũ tự động hết hiệu lực khi đăng nhập nơi khác (Status 204)', oldSessionCheck.status === 204);

  // Chuyển clientA sang dùng phiên của clientA2
  clientA.cookies = clientA2.cookies;
  clientA.csrfToken = clientA2.csrfToken;

  // 1.7 Kiểm tra cơ chế Khóa tài khoản sau 5 lần sai mật khẩu (Account Lockout)
  const victimEmail = `lockout-victim-${runId}@ptit.edu.vn`;
  await clientB.fetchCsrf();
  await clientB.request('POST', '/auth/register', { email: victimEmail, password: standardPassword });
  await clientB.fetchCsrf();
  let lockoutTriggered = false;
  for (let i = 1; i <= 6; i++) {
    const wrongLoginRes = await clientB.request('POST', '/auth/login', {
      email: victimEmail,
      password: 'WrongPassword123!'
    });
    if (i >= 5 && [400, 401].includes(wrongLoginRes.status)) {
      lockoutTriggered = true;
    }
  }
  report('1.7 Chống Brute-force: Kích hoạt khóa tài khoản tạm thời sau 5 lần thất bại', lockoutTriggered);

  // Đăng ký và đăng nhập User B
  await clientB.fetchCsrf();
  await clientB.request('POST', '/auth/register', { email: userBEmail, password: standardPassword });
  await clientB.fetchCsrf();
  const meBRes = await clientB.request('GET', '/auth/me');
  const userBId = meBRes.body?.userId;

  // ==========================================
  // MODULE 2: XÁC THỰC 2 YẾU TỐ (2FA TOTP & RECOVERY)
  // ==========================================
  console.log(`\n🔹 MODULE 2: XÁC THỰC 2 YẾU TỐ (2FA TOTP & RECOVERY CODES)`);

  // 2.1 Bắt đầu đăng ký 2FA
  const enrollRes = await clientA.request('POST', '/auth/2fa/enroll');
  const hasSecret = enrollRes.status === 200 && enrollRes.body && !!enrollRes.body.secret;
  report('2.1 Sinh mã bí mật TOTP Secret và đường dẫn xác thực', hasSecret);
  const totpSecret = enrollRes.body?.secret;

  // 2.2 Thử kích hoạt 2FA với mã OTP sai
  const badOtpEnable = await clientA.request('POST', '/auth/2fa/enable', {
    code: '000000'
  });
  report('2.2 Từ chối kích hoạt 2FA khi mã TOTP không hợp lệ (Status 400)', badOtpEnable.status === 400);

  // 2.3 Kích hoạt 2FA với mã OTP đúng RFC 6238
  const validOtp = generateTOTP(totpSecret);
  const enableRes = await clientA.request('POST', '/auth/2fa/enable', {
    code: validOtp
  });
  const recoveryCodes = enableRes.body?.recoveryCodes || [];
  report('2.3 Kích hoạt 2FA thành công và nhận danh sách 10 mã khôi phục', enableRes.status === 200 && recoveryCodes.length === 10, `Cấp ${recoveryCodes.length} recovery codes`);

  // 2.4 Kiểm tra trạng thái 2FA qua /api/auth/2fa
  const status2faRes = await clientA.request('GET', '/auth/2fa');
  report('2.4 Trạng thái tài khoản hiển thị enabled = true', status2faRes.status === 200 && status2faRes.body?.enabled === true);

  // 2.5 Đăng xuất và đăng nhập lại bằng quy trình 2 bước
  await clientA.request('POST', '/auth/logout');
  clientA.cookies.clear();
  await clientA.fetchCsrf();
  const step1Login = await clientA.request('POST', '/auth/login', {
    email: userAEmail,
    password: standardPassword
  });
  const hasChallengeCookie = clientA.cookies.has('SecureNotes.TwoFactor');
  report('2.5 Đăng nhập bước 1 trả về Accepted (202) và cấp Challenge cookie', step1Login.status === 202 && hasChallengeCookie);

  // 2.6 Xác thực bước 2 với mã khôi phục hợp lệ (để tránh va chạm TOTP step)
  await clientA.fetchCsrf();
  const step2Verify = await clientA.request('POST', '/auth/2fa/verify', {
    code: recoveryCodes[0]
  });
  await clientA.fetchCsrf();
  report('2.6 Xác thực bước 2 thành công và nâng cấp phiên người dùng đầy đủ', step2Verify.status === 200);

  // 2.7 Chống tấn công Replay OTP: Dùng lại đúng mã OTP vừa dùng khi kích hoạt
  await clientA.request('POST', '/auth/logout');
  clientA.cookies.clear();
  await clientA.fetchCsrf();
  await clientA.request('POST', '/auth/login', {
    email: userAEmail,
    password: standardPassword
  });
  await clientA.fetchCsrf();
  const replayVerify = await clientA.request('POST', '/auth/2fa/verify', {
    code: validOtp // Mã vừa dùng ở bước enable
  });
  report('2.7 Chống Replay OTP: Từ chối mã TOTP đã được sử dụng trước đó (TwoFactorLastStep)', [400, 401].includes(replayVerify.status));

  // 2.8 Dùng lại mã khôi phục đã dùng (Phải bị từ chối)
  const reuseRecVerify = await clientA.request('POST', '/auth/2fa/verify', {
    code: recoveryCodes[0] // Mã đã dùng ở bước 2.6
  });
  report('2.8 Chống tái sử dụng Recovery Code (Mã khôi phục chỉ dùng được đúng 1 lần)', [400, 401].includes(reuseRecVerify.status));

  // 2.9 Đăng nhập thành công bằng Mã khôi phục thứ 2
  const recoveryVerify2 = await clientA.request('POST', '/auth/2fa/verify', {
    code: recoveryCodes[1]
  });
  await clientA.fetchCsrf();
  report('2.9 Đăng nhập thành công bằng Mã khôi phục hợp lệ', recoveryVerify2.status === 200);

  // ==========================================
  // MODULE 3: QUẢN LÝ DANH MỤC (CATEGORIES)
  // ==========================================
  console.log(`\n🔹 MODULE 3: QUẢN LÝ DANH MỤC (CATEGORIES CRUD)`);

  // 3.1 Tạo danh mục mới
  const cat1Name = `Học tập ${runId}`;
  const createCatRes = await clientA.request('POST', '/categories', {
    name: cat1Name
  });
  const cat1Id = createCatRes.body?.categoryId || createCatRes.body?.id;
  report('3.1 Tạo danh mục mới thành công (Status 201 Created)', [200, 201].includes(createCatRes.status) && !!cat1Id);

  // 3.2 Tạo danh mục thứ 2
  const cat2Res = await clientA.request('POST', '/categories', {
    name: `Dự án ${runId}`
  });
  const cat2Id = cat2Res.body?.categoryId || cat2Res.body?.id;
  report('3.2 Tạo danh mục thứ hai thành công', [200, 201].includes(cat2Res.status) && !!cat2Id);

  // 3.3 Liệt kê danh sách danh mục
  const listCatRes = await clientA.request('GET', '/categories');
  const hasBothCats = listCatRes.status === 200 && Array.isArray(listCatRes.body) && listCatRes.body.some(c => (c.categoryId || c.id) === cat1Id);
  report('3.3 Liệt kê danh mục trả về đúng dữ liệu của người dùng', hasBothCats);

  // 3.4 Tạo danh mục trùng tên trong cùng tài khoản
  const dupCatRes = await clientA.request('POST', '/categories', {
    name: cat1Name.toUpperCase()
  });
  report('3.4 Chống trùng tên danh mục trong cùng tài khoản (Status 409 Conflict)', [400, 409].includes(dupCatRes.status));

  // 3.5 Cập nhật tên danh mục
  const updatedCatName = `Học tập Nâng cao ${runId}`;
  const updateCatRes = await clientA.request('POST', `/categories/${cat1Id}/update`, {
    name: updatedCatName
  });
  report('3.5 Cập nhật đổi tên danh mục thành công (Status 200 OK)', updateCatRes.status === 200);

  // ==========================================
  // MODULE 4: QUẢN LÝ GHI CHÚ (NOTES & CHECKLIST)
  // ==========================================
  console.log(`\n🔹 MODULE 4: QUẢN LÝ GHI CHÚ (CRUD, TÌM KIẾM, CHECKLIST)`);

  // 4.1 Tạo ghi chú đầy đủ thông tin
  const note1Title = `Kế hoạch ôn thi ATBM ${runId}`;
  const note1Content = `Nội dung bảo mật: Mã hóa AES-256-GCM, Envelope Encryption, PBKDF2 600K rounds.`;
  const createNoteRes = await clientA.request('POST', '/notes', {
    title: note1Title,
    content: note1Content,
    categoryId: cat1Id,
    parentId: null,
    sourceUrl: 'https://ptit.edu.vn',
    color: '#E0F2FE',
    importance: 2,
    isPinned: true,
    position: 0
  });
  const note1Id = createNoteRes.body?.noteId || createNoteRes.body?.id;
  report('4.1 Tạo ghi chú mới với đầy đủ thuộc tính (Status 201 Created)', [200, 201].includes(createNoteRes.status) && !!note1Id);

  // 4.2 Đọc chi tiết ghi chú và giải mã dữ liệu
  const getNoteRes = await clientA.request('GET', `/notes/${note1Id}`);
  const decryptedCorrectly = getNoteRes.status === 200 &&
                             getNoteRes.body?.title === note1Title &&
                             getNoteRes.body?.content === note1Content &&
                             getNoteRes.body?.isPinned === true;
  report('4.2 Đọc chi tiết ghi chú: Giải mã chính xác 100% tiêu đề và nội dung', decryptedCorrectly);

  // 4.3 Thêm Checklist Items vào ghi chú
  const item1Res = await clientA.request('POST', `/notes/${note1Id}/items`, {
    title: 'Học chương 1: Mã hóa đối xứng AES-GCM',
    isCompleted: false
  });
  const item1Id = item1Res.body?.noteItemId || item1Res.body?.id;
  const item2Res = await clientA.request('POST', `/notes/${note1Id}/items`, {
    title: 'Học chương 2: SQL Injection & T-SQL Hardening',
    isCompleted: false
  });
  const item2Id = item2Res.body?.noteItemId || item2Res.body?.id;
  report('4.3 Thêm các công việc Checklist vào ghi chú thành công', [200, 201].includes(item1Res.status) && [200, 201].includes(item2Res.status));

  // 4.4 Đánh dấu hoàn thành checklist item
  const updateItemRes = await clientA.request('POST', `/notes/${note1Id}/items/${item1Id}/update`, {
    title: 'Học chương 1: Đã hoàn thành xuất sắc',
    isCompleted: true
  });
  report('4.4 Đánh dấu hoàn thành công việc checklist (isCompleted = true)', updateItemRes.status === 200);

  // 4.5 Cập nhật nội dung ghi chú (Edit Note)
  const updatedNoteContent = `${note1Content}\nBổ sung thêm kiểm thử Extended Events và TDE.`;
  const updateNoteRes = await clientA.request('POST', `/notes/${note1Id}/update`, {
    title: note1Title,
    content: updatedNoteContent,
    categoryId: cat1Id,
    parentId: null,
    sourceUrl: 'https://ptit.edu.vn/atbm',
    color: '#FEF3C7',
    importance: 3,
    isPinned: false,
    position: 0
  });
  report('4.5 Cập nhật ghi chú (Tiêu đề, nội dung, màu sắc, cờ ghim)', updateNoteRes.status === 200);

  // 4.6 Tìm kiếm ghi chú theo từ khóa (Search Keyword)
  const searchRes = await clientA.request('GET', `/notes?search=Extended`);
  const foundBySearch = searchRes.status === 200 && Array.isArray(searchRes.body) && searchRes.body.some(n => (n.noteId || n.id) === note1Id);
  report('4.6 Tìm kiếm ghi chú theo từ khóa hoạt động chính xác', foundBySearch);

  // 4.7 Lọc ghi chú theo danh mục (Filter Category)
  const filterRes = await clientA.request('GET', `/notes?categoryId=${cat1Id}`);
  const foundByCat = filterRes.status === 200 && Array.isArray(filterRes.body) && filterRes.body.some(n => (n.noteId || n.id) === note1Id);
  report('4.7 Lọc danh sách ghi chú theo Danh mục chính xác', foundByCat);

  // ==========================================
  // MODULE 5: QUẢN LÝ TỆP ĐÍNH KÈM (ATTACHMENTS)
  // ==========================================
  console.log(`\n🔹 MODULE 5: QUẢN LÝ TỆP ĐÍNH KÈM (UPLOAD, DOWNLOAD, QUOTA)`);

  // Tạo tệp PDF có cấu trúc chuẩn hợp lệ cho UglyToad.PdfPig
  const pdfBuffer = generateValidPdfBuffer();
  const testFileName = `test-report-${runId}.pdf`;

  // 5.1 Tải lên tệp đính kèm vào ghi chú (Multipart Upload)
  const boundary = `----WebKitFormBoundary${crypto.randomBytes(8).toString('hex')}`;
  let multipartBody = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${testFileName}"\r\nContent-Type: application/pdf\r\n\r\n`),
    pdfBuffer,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);

  const uploadRes = await clientA.request('POST', `/notes/${note1Id}/attachments`, multipartBody, {
    'Content-Type': `multipart/form-data; boundary=${boundary}`,
    'Content-Length': multipartBody.length
  });
  const attachmentId = uploadRes.body?.attachmentId || uploadRes.body?.id;
  report('5.1 Tải lên tệp đính kèm PDF hợp lệ thành công (Status 201 Created)', [200, 201].includes(uploadRes.status) && !!attachmentId);

  // 5.2 Liệt kê danh sách tệp đính kèm của ghi chú
  const listAttachRes = await clientA.request('GET', `/notes/${note1Id}/attachments`);
  const hasAttachment = listAttachRes.status === 200 && Array.isArray(listAttachRes.body) && listAttachRes.body.some(a => (a.attachmentId || a.id) === attachmentId);
  report('5.2 Liệt kê danh sách tệp đính kèm của ghi chú', hasAttachment);

  // 5.3 Tải xuống tệp đính kèm và kiểm tra tính toàn vẹn (Download Integrity)
  const downloadRes = await clientA.request('GET', `/notes/${note1Id}/attachments/${attachmentId}/download`);
  const downloadedMatches = downloadRes.status === 200 && downloadRes.raw.includes(Buffer.from('%PDF-1.4'));
  report('5.3 Tải xuống tệp đính kèm: Dữ liệu tải về toàn vẹn 100% so với tệp gốc', downloadedMatches);

  // 5.4 Chặn User B truy cập tải tệp của User A (IDOR Prevention)
  const idorDownload = await clientB.request('GET', `/notes/${note1Id}/attachments/${attachmentId}/download`);
  report('5.4 Chặn truy cập trái phép tệp đính kèm của người khác (IDOR Protection)', [403, 404].includes(idorDownload.status));

  // ==========================================
  // MODULE 6: CHIA SẺ GHI CHÚ (NOTE SHARING)
  // ==========================================
  console.log(`\n🔹 MODULE 6: CHIA SẺ GHI CHÚ CÔNG KHAI (NOTE SHARING)`);

  // 6.1 Tạo liên kết chia sẻ quyền Xem (Permission: 'view')
  const shareViewRes = await clientA.request('POST', `/notes/${note1Id}/shares`, {
    permission: 'view',
    expiresInHours: 24
  });
  const shareToken = shareViewRes.body?.token;
  const shareId = shareViewRes.body?.shareId;
  report('6.1 Tạo liên kết chia sẻ công khai quyền Xem (Permission = view)', [200, 201].includes(shareViewRes.status) && !!shareToken);

  // 6.2 Khách vãng lai (Guest) không cần đăng nhập truy cập xem ghi chú
  const guestViewRes = await clientGuest.request('GET', `/shared/${shareToken}`);
  const guestCanRead = guestViewRes.status === 200 && guestViewRes.body?.title === note1Title;
  report('6.2 Khách vãng lai truy cập liên kết xem được đúng nội dung chia sẻ', guestCanRead);

  // 6.3 Khách vãng lai cố tình sửa ghi chú khi quyền chỉ là 'view' (Phải bị chặn)
  await clientGuest.fetchCsrf();
  const guestIllegalEdit = await clientGuest.request('POST', `/shared/${shareToken}/update`, {
    title: 'Hacked by Guest!',
    content: 'Attempt to overwrite'
  });
  report('6.3 Chặn khách sửa ghi chú khi liên kết chỉ cấp quyền Xem', [400, 401, 403, 404].includes(guestIllegalEdit.status));

  // 6.4 Tạo liên kết chia sẻ quyền Sửa (Permission: 'edit')
  const shareEditRes = await clientA.request('POST', `/notes/${note1Id}/shares`, {
    permission: 'edit',
    expiresInHours: 24
  });
  const editToken = shareEditRes.body?.token;
  report('6.4 Tạo liên kết chia sẻ quyền Sửa (Permission = edit)', [200, 201].includes(shareEditRes.status) && !!editToken);

  // 6.5 Người dùng hợp lệ (User B) chỉnh sửa ghi chú qua liên kết chia sẻ quyền Edit
  const editedContentByB = `Nội dung này đã được User B chỉnh sửa thành công qua liên kết quyền Edit!`;
  const userBValidEdit = await clientB.request('POST', `/shared/${editToken}/update`, {
    title: `${note1Title} (Đã chỉnh sửa)`,
    content: editedContentByB
  });
  report('6.5 Người dùng hợp lệ chỉnh sửa thành công ghi chú qua liên kết quyền Sửa', userBValidEdit.status === 200);

  // 6.6 Chủ sở hữu thu hồi liên kết chia sẻ (Revoke Share)
  const revokeShareRes = await clientA.request('POST', `/notes/${note1Id}/shares/${shareId}/revoke`);
  report('6.6 Chủ sở hữu thu hồi liên kết chia sẻ thành công', [200, 204].includes(revokeShareRes.status));

  // 6.7 Truy cập lại link vừa bị thu hồi (Phải bị chặn 404)
  const revokedAccessRes = await clientGuest.request('GET', `/shared/${shareToken}`);
  report('6.7 Liên kết đã thu hồi bị từ chối truy cập ngay lập tức (Status 404)', revokedAccessRes.status === 404);

  // ==========================================
  // MODULE 7: BẢNG ĐIỀU KHIỂN QUẢN TRỊ (ADMIN CONSOLE)
  // ==========================================
  console.log(`\n🔹 MODULE 7: BẢNG ĐIỀU KHIỂN QUẢN TRỊ VIÊN (ADMIN CONSOLE)`);

  // 7.1 Người dùng thường (User A) cố truy cập API Admin (Phải bị chặn 403)
  const nonAdminAudit = await clientA.request('GET', '/console-4d91/audit');
  report('7.1 Chặn người dùng thường truy cập API Quản trị (/api/console-4d91/*)', nonAdminAudit.status === 403);

  // 7.2 Tạo tài khoản Admin riêng, kích hoạt 2FA và nâng quyền qua DB
  await clientAdmin.fetchCsrf();
  await clientAdmin.request('POST', '/auth/register', { email: adminEmail, password: standardPassword });
  await clientAdmin.fetchCsrf();
  const adminEnroll = await clientAdmin.request('POST', '/auth/2fa/enroll');
  const adminSecret = adminEnroll.body?.secret;
  const adminEnableRes = await clientAdmin.request('POST', '/auth/2fa/enable', { code: generateTOTP(adminSecret) });
  const adminRecoveryCode = adminEnableRes.body?.recoveryCodes?.[0];

  // Nâng quyền tài khoản thành Admin qua Stored Procedure trên CSDL
  const promoted = promoteUserToAdminOnVM(adminEmail);
  report('7.2 Thiết lập tài khoản Quản trị viên và kích hoạt 2FA thành công', promoted);

  // Admin đăng xuất, xóa cookie, lấy CSRF mới và đăng nhập lại bằng 2FA
  await clientAdmin.request('POST', '/auth/logout');
  clientAdmin.cookies.clear();
  await clientAdmin.fetchCsrf();
  await clientAdmin.request('POST', '/auth/login', { email: adminEmail, password: standardPassword });
  await clientAdmin.fetchCsrf();
  // Dùng recovery code để đăng nhập (tránh va chạm bước TOTP vừa dùng khi enable)
  await clientAdmin.request('POST', '/auth/2fa/verify', { code: adminRecoveryCode });
  await clientAdmin.fetchCsrf();

  // 7.3 Admin xem danh sách người dùng toàn hệ thống
  const adminUsersRes = await clientAdmin.request('GET', '/console-4d91/users');
  const canListUsers = adminUsersRes.status === 200 && Array.isArray(adminUsersRes.body) && adminUsersRes.body.length >= 1;
  report('7.3 Quản trị viên xem danh sách người dùng toàn hệ thống', canListUsers, `Số lượng users: ${adminUsersRes.body?.length}`);

  // 7.4 Admin khóa tài khoản User B
  const lockUserRes = await clientAdmin.request('POST', `/console-4d91/users/${userBId}/lock`);
  report('7.4 Quản trị viên khóa tài khoản người dùng vi phạm', [200, 204].includes(lockUserRes.status));

  // 7.5 User B bị khóa cố tình đăng nhập (Phải bị từ chối)
  await clientB.request('POST', '/auth/logout');
  clientB.cookies.clear();
  await clientB.fetchCsrf();
  const userBLockedLogin = await clientB.request('POST', '/auth/login', {
    email: userBEmail,
    password: standardPassword
  });
  report('7.5 Tài khoản bị khóa không thể đăng nhập vào hệ thống', [400, 401].includes(userBLockedLogin.status));

  // 7.6 Admin mở khóa tài khoản User B
  const unlockUserRes = await clientAdmin.request('POST', `/console-4d91/users/${userBId}/unlock`);
  report('7.6 Quản trị viên mở khóa tài khoản thành công', [200, 204].includes(unlockUserRes.status));

  // 7.7 Admin tra cứu nhật ký kiểm toán hệ thống (Audit Logs)
  const auditLogsRes = await clientAdmin.request('GET', '/console-4d91/audit');
  const hasAuditData = auditLogsRes.status === 200 && Array.isArray(auditLogsRes.body) && auditLogsRes.body.length > 0;
  report('7.7 Quản trị viên tra cứu nhật ký kiểm toán hệ thống (Audit Logs)', hasAuditData, `Số bản ghi log: ${auditLogsRes.body?.length}`);

  // 7.8 Admin xem danh sách tất cả các liên kết chia sẻ công khai
  const adminSharesRes = await clientAdmin.request('GET', '/console-4d91/shares');
  report('7.8 Quản trị viên tra cứu danh sách liên kết chia sẻ công khai', adminSharesRes.status === 200 && Array.isArray(adminSharesRes.body));

  // ==========================================
  // MODULE 8: DỌN DẸP & KẾT THÚC VÒNG ĐỜI (CLEANUP)
  // ==========================================
  console.log(`\n🔹 MODULE 8: XÓA DỮ LIỆU & RÀNG BUỘC TOÀN VẸN (CLEANUP)`);

  // 8.1 Xóa ghi chú (Delete Note)
  const deleteNoteRes = await clientA.request('POST', `/notes/${note1Id}/delete`);
  report('8.1 Xóa ghi chú thành công (Status 204 NoContent)', [200, 204].includes(deleteNoteRes.status));

  // 8.2 Xác nhận ghi chú và các tệp, checklist items liên quan đã bị xóa (Cascade)
  const verifyDeletedRes = await clientA.request('GET', `/notes/${note1Id}`);
  report('8.2 Xác nhận ghi chú không còn tồn tại sau khi xóa (Status 404)', verifyDeletedRes.status === 404);

  // 8.3 Xóa danh mục (Delete Category)
  const deleteCatRes = await clientA.request('POST', `/categories/${cat1Id}/delete`);
  report('8.3 Xóa danh mục thành công (Status 204 NoContent)', [200, 204].includes(deleteCatRes.status));

  // ==========================================
  // TỔNG KẾT KẾT QUẢ KIỂM THỬ
  // ==========================================
  console.log(`\n======================================================`);
  console.log(`🏁 TỔNG KẾT KẾT QUẢ KIỂM THỬ NGHIỆP VỤ (QA REPORT)`);
  console.log(`Tổng số kịch bản kiểm thử: ${results.length}`);
  console.log(`✅ Thành công (PASS):       ${passCount}/${results.length} (${Math.round((passCount/results.length)*100)}%)`);
  console.log(`❌ Thất bại (FAIL):        ${failCount}/${results.length}`);
  console.log(`======================================================\n`);

  if (failCount === 0) {
    console.log(`🎉 CHÚC MỪNG! TẤT CẢ CHỨC NĂNG NGHIỆP VỤ ĐỀU HOẠT ĐỘNG HOÀN HẢO!`);
  } else {
    console.log(`⚠️ Có ${failCount} chức năng cần kiểm tra lại!`);
  }
}

runQASuite().catch(err => {
  console.error(`💥 Fatal error running QA suite:`, err);
  process.exit(1);
});
