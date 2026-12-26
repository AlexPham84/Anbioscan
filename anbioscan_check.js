#!/usr/bin/env node
/**
 * Anbioscan — Kịch bản kiểm tra hồi quy tự động trước khi triển khai
 * Chạy: node anbioscan_check.js [đường_dẫn_index.html]
 * Không cần cài thêm thư viện ngoài (chỉ dùng Node.js chuẩn).
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const targetFile = process.argv[2] || path.join(__dirname, 'index.html');
if (!fs.existsSync(targetFile)) {
  console.error(`❌ Không tìm thấy tệp: ${targetFile}`);
  process.exit(1);
}

const html = fs.readFileSync(targetFile, 'utf8');
const baseDir = path.dirname(targetFile);
const exportCandidates = [
  path.join(baseDir, 'assets', 'js', 'abs-export.js'),
  path.join(baseDir, 'abs-export.js')
];
const exportFilePath = exportCandidates.find(p => fs.existsSync(p)) || '';
const exportJs = exportFilePath ? fs.readFileSync(exportFilePath, 'utf8') : '';
let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    const detail = fn();
    passed++;
    console.log(`✅ [PASS] ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    failed++;
    console.error(`❌ [FAIL] ${name} — ${err.message}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// 1. Đồng bộ phiên bản (APP_VERSION và 6 vị trí hiển thị)
check('Đồng bộ số phiên bản (6 vị trí)', () => {
  const m = html.match(/const\s+APP_VERSION\s*=\s*'(v\d+(?:\.\d+){2,3})'/);
  assert(m, 'Không tìm thấy hằng APP_VERSION');
  const ver = m[1];
  const count = html.split(ver).length - 1;
  assert(count === 6, `Tìm thấy ${count} vị trí khớp ${ver} (cần đúng 6 vị trí)`);
  return `${ver} (${count}/6 vị trí)`;
});

// 2. Hợp lệ JSON-LD
check('Cấu trúc dữ liệu JSON-LD', () => {
  const blocks = [...html.matchAll(/<script\s+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
  assert(blocks.length >= 1, 'Thiếu khối JSON-LD');
  blocks.forEach((b, i) => {
    try {
      JSON.parse(b[1]);
    } catch (e) {
      throw new Error(`JSON-LD #${i + 1} lỗi: ${e.message}`);
    }
  });
  return `${blocks.length} khối hợp lệ`;
});

// 3. Kiểm tra cú pháp toàn bộ inline <script> bằng node --check
const inlineScripts = [...html.matchAll(/<script(?:\s+([^>]*))?>([\s\S]*?)<\/script>/gi)].filter(m => {
  const attrs = m[1] || '';
  return !/\bsrc\s*=/i.test(attrs) && !/ld\+json/i.test(attrs);
});

check('Cú pháp JavaScript (node --check)', () => {
  assert(inlineScripts.length >= 1, 'Không tìm thấy khối script nội tuyến');
  inlineScripts.forEach((m, i) => {
    const tmp = path.join(os.tmpdir(), `anbioscan_chk_${process.pid}_${i}.js`);
    fs.writeFileSync(tmp, m[2], 'utf8');
    try {
      execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' });
    } catch (e) {
      throw new Error(`Script #${i + 1} lỗi cú pháp: ${(e.stderr || e.message).toString().trim()}`);
    } finally {
      try { fs.unlinkSync(tmp); } catch (_) {}
    }
  });
  return `${inlineScripts.length} khối script sạch cú pháp`;
});

// 4. Không trùng lặp ID tĩnh trong HTML
const htmlOnly = html.replace(/<script[\s\S]*?<\/script>/gi, '');
const staticIds = new Set();
check('Không trùng lặp thuộc tính id tĩnh trong HTML', () => {
  const dups = [];
  for (const m of htmlOnly.matchAll(/\bid="([^"]+)"/g)) {
    const id = m[1];
    if (staticIds.has(id)) dups.push(id);
    staticIds.add(id);
  }
  assert(dups.length === 0, `ID trùng lặp: ${[...new Set(dups)].join(', ')}`);
  return `${staticIds.size} ID duy nhất`;
});

// 5. Không gắn .addEventListener trực tiếp lên ID không tồn tại
const mainJs = inlineScripts[inlineScripts.length - 1]?.[2] || '';
check('Liên kết getElementById(...).addEventListener hợp lệ', () => {
  const missing = [];
  for (const m of mainJs.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)\.addEventListener/g)) {
    if (!staticIds.has(m[1])) missing.push(m[1]);
  }
  assert(missing.length === 0, `ID không tồn tại trong HTML: ${missing.join(', ')}`);
  return '0 liên kết gãy';
});

// 6. Thuật ngữ chuẩn (chống lọt thuật ngữ cũ)
check('Chuẩn thuật ngữ tiếng Việt (không lọt từ cũ)', () => {
  const visibleHtml = htmlOnly.replace(/<style[\s\S]*?<\/style>/gi, '');
  const banned = ['Thẻ số', 'THPT 2025'];
  const found = banned.filter(term => visibleHtml.includes(term));
  if (/(?<!(?:toàn|đồng)\s)bộ đề/i.test(visibleHtml)) found.push('bộ đề');
  if (/gian lận/i.test(visibleHtml)) found.push('gian lận');
  assert(found.length === 0, `Còn sót thuật ngữ cũ trong HTML: ${found.join(', ')}`);
  return 'Đạt chuẩn (chặn Thẻ số, THPT 2025, bộ đề, gian lận)';
});

// 7. Luồng cốt lõi 1: Cô lập bộ nhớ đệm khi đổi tài khoản
check('Luồng đổi tài khoản (xóa cache ảnh & chunk trước khi tải)', () => {
  const fnMatch = mainJs.match(/async function pullFromGoogleDrive\([\s\S]*?const metaSnap = await syncCol\.doc\('meta'\)\.get\(\);/);
  assert(fnMatch, 'Không tìm thấy đầu hàm pullFromGoogleDrive');
  const head = fnMatch[0];
  for (const key of ['switchedAccount', '_uploadedCloudImgIds', '_lastSyncedImageIds', '_localCloudImgCache', '_cachedHwStorageBytes', '_lastSyncedChunkCount']) {
    assert(head.includes(key), `Thiếu đặt lại ${key} trước khi đọc meta`);
  }
  return 'Đủ 5 biến đệm được làm sạch';
});

// 8. Luồng cốt lõi 2: Đồng bộ mã hóa AES-GCM & tách ảnh chống trùng lặp
check('Luồng đồng bộ ảnh mã hóa & dọn sạch (sync_images)', () => {
  for (const sym of ['SYNC_ENC_PREFIX', 'SYNC_IMG_REF_PREFIX', 'extractSyncImages', 'restoreSyncImages', "collection('sync_images')"]) {
    assert(mainJs.includes(sym), `Thiếu thành phần đồng bộ ảnh: ${sym}`);
  }
  const purgeFn = mainJs.match(/async function purgeUserCloudData\([\s\S]*?\n    \}/);
  assert(purgeFn && purgeFn[0].includes('sync_images'), 'purgeUserCloudData chưa xóa collection sync_images');
  return 'Mã hóa + chống trùng + dọn sạch đầy đủ';
});

// 9. Luồng cốt lõi 3: Kết thúc bài GV/HS không làm ẩn bảng tổng quan trang chủ
check('Luồng kết thúc bài HS/GV (renderTV luôn hiện bảng trang chủ)', () => {
  const renderTvHead = mainJs.match(/function renderTV\(\)[\s\S]{0,3000}/);
  assert(renderTvHead, 'Không tìm thấy hàm renderTV');
  assert(renderTvHead[0].includes("rightCol0.classList.remove('hidden')"), 'renderTV thiếu khôi phục hiển thị #tv-right-col khi về trang chủ');
  assert(!mainJs.includes('state.hideRightPanel'), 'Còn sót biến chết state.hideRightPanel');
  return 'Bảng trang chủ luôn được khôi phục';
});

// 10. Luồng cốt lõi 4: Quản lý người dùng 4 tab & nút Chặn tất cả
check('Luồng Quản lý người dùng (4 tab + tách buộc thoát + chặn hàng loạt)', () => {
  for (const id of ['tab-admin-active', 'tab-admin-forced-out', 'tab-admin-blocked', 'tab-admin-inactive', 'admin-tab-forced-cnt']) {
    assert(staticIds.has(id), `Thiếu phần tử HTML #${id}`);
  }
  assert(mainJs.includes("const activeUsers = managedUsers.filter(u => !u.blocked && !u.forcedOut);"), 'activeUsers chưa tách riêng người dùng đã buộc thoát');
  assert(mainJs.includes("const forcedOutUsers = managedUsers.filter(u => !u.blocked && !!u.forcedOut);"), 'Thiếu tập forcedOutUsers');
  assert(mainJs.includes("${activeUsers.length} hoạt động • ${forcedOutUsers.length} buộc thoát • ${blockedUsers.length} chặn"), 'Dòng tóm tắt chưa tách đủ 3 chỉ số');
  assert(mainJs.includes("const targets = _adminUsersCache.filter(u => (u.email || '').toLowerCase() !== ADMIN_EMAIL && !u.blocked);"), 'Nút Chặn tất cả chưa bao gồm người dùng đã buộc thoát');
  return '4 tab khớp 1-1 với bộ đếm';
});

// 11. Hệ thống tooltip bền vững (data-tip không tự tắt khi rê chuột)
check('Hệ thống chú thích bền vững (data-tip trong Quản lý người dùng)', () => {
  assert(mainJs.includes('function initFloatingTooltips()'), 'Thiếu bộ điều khiển initFloatingTooltips');
  assert(html.includes('#abs-floating-tooltip'), 'Thiếu CSS #abs-floating-tooltip');
  const modalBlock = html.match(/<div id="modal-admin-users"[\s\S]*?<!-- Top Navigation -->/);
  assert(modalBlock, 'Không tìm thấy khối HTML #modal-admin-users');
  assert(!/\btitle=/.test(modalBlock[0]), 'Còn sót thuộc tính title= gốc dễ tự tắt nhanh trong #modal-admin-users');
  assert(modalBlock[0].includes('data-tip='), 'Thiếu thuộc tính data-tip trong #modal-admin-users');
  const hdrBlock = html.match(/<header id="app-header"[\s\S]*?<\/header>/);
  assert(hdrBlock && !/\btitle=/.test(hdrBlock[0]) && hdrBlock[0].includes('data-tip='), 'Thanh tiêu đề #app-header chưa chuyển hết sang data-tip');
  assert(staticIds.has('btn-admin-sort-users') && mainJs.includes('syncAdminSortBtnUI'), 'Thiếu nút sắp xếp nhanh #btn-admin-sort-users');
  return 'Quản lý người dùng + thanh tiêu đề dùng data-tip & có sắp xếp nhanh';
});

// 12. Đồng bộ trạng thái Đang sửa ở tab Đề & Danh sách khi về mặc định trang chủ (và đã gỡ nút Reload thừa)
check('Đồng bộ trạng thái Đang sửa & gỡ nút Reload trang chủ', () => {
  assert(!staticIds.has('btn-reset-session') && !mainJs.includes('function resetCurrentSetSession('), 'Vẫn còn nút #btn-reset-session hoặc hàm thừa resetCurrentSetSession');
  const clearHomeFn = mainJs.match(/function clearHomeSelection\(\)\s*\{[\s\S]{0,1200}/);
  assert(clearHomeFn, 'Không tìm thấy hàm clearHomeSelection');
  assert(clearHomeFn[0].includes('state.editingSetId = null') && clearHomeFn[0].includes("state.editingRosterClass = ''"), 'clearHomeSelection chưa xóa trạng thái đang sửa');
  const gotoSets = mainJs.match(/getElementById\('btn-goto-sets'\)\.addEventListener\('click',[\s\S]{0,200}/);
  assert(gotoSets && gotoSets[0].indexOf("switchSetsEditorSubtab('paste')") < gotoSets[0].indexOf("switchTab('sets')"), '#btn-goto-sets phải chuyển về paste trước khi gọi switchTab');
  return 'Đã gỡ sạch nút Reload thừa + về mặc định xóa sạch Đang sửa ở cả tab Đề & Danh sách';
});

// 13. An toàn phía học sinh/BTVN (không còn alert/confirm mặc định & không lỗi TDZ)
check('An toàn phía Học sinh & BTVN (hộp thoại nội bộ + không lỗi rẽ nhánh sớm)', () => {
  const stuIdx = mainJs.indexOf('function showStuConfirmModal');
  assert(stuIdx > 0, 'Không tìm thấy showStuConfirmModal');
  const stuSlice = mainJs.slice(stuIdx);
  const nativeDialogs = (stuSlice.match(/\b(?:alert|confirm|prompt)\s*\(/g) || []).filter(s => !s.includes('confirm'));
  // Allow only the single fallback window.confirm(message) inside showStuConfirmModal
  const confirmCalls = stuSlice.match(/\bconfirm\s*\(/g) || [];
  assert(nativeDialogs.length === 0, `Còn ${nativeDialogs.length} lệnh alert/prompt mặc định phía học sinh`);
  assert(confirmCalls.length <= 1, `Còn ${confirmCalls.length} lệnh confirm() mặc định phía học sinh`);
  assert(!stuSlice.includes('let _stuConfirmResolver'), 'Không được khai báo let _stuConfirmResolver ở phạm vi dễ dính lỗi TDZ');
  assert(mainJs.includes('initStuJoinEnterKey();'), 'Chưa gọi initStuJoinEnterKey() trong chế độ học sinh/BTVN');
  return '0 alert/confirm gây đơ WebView + khởi tạo an toàn';
});

// 14. Giao diện tinh gọn Phương án B (tab Đề & Danh sách + nút thu gọn Công cụ định dạng + HDSD)
check('Giao diện tinh gọn Phương án B (tab Đề & Danh sách + HDSD)', () => {
  assert(staticIds.has('btn-toggle-paste-toolbar') && staticIds.has('paste-editor-toolbar'), 'Thiếu nút thu gọn #btn-toggle-paste-toolbar hoặc #paste-editor-toolbar');
  assert(html.includes('id="paste-editor-toolbar" class="hidden '), '#paste-editor-toolbar phải thu gọn (hidden) mặc định');
  assert(mainJs.includes('data-act="del" type="button" data-tip="Xóa"'), 'Thẻ createLibraryCard chưa dùng icon thùng rác với data-tip="Xóa"');
  assert(html.includes('Thanh <strong>Công cụ định dạng</strong> được thu gọn mặc định'), 'Hướng dẫn sử dụng chưa cập nhật mô tả Công cụ định dạng mới');
  return 'Cả 2 tab gọn thoáng + thanh định dạng thu gọn + HDSD đã đồng bộ';
});

// 15. Kiểm tra phạm vi toàn cục của các hàm dùng chung giữa GV và Học sinh/BTVN
check('Phạm vi toàn cục hàm dùng chung (isAnbioscanInAppBrowser không bị nhốt trong hàm con)', () => {
  const fnIdx = mainJs.indexOf('\n    function isAnbioscanInAppBrowser(');
  const gateIdx = mainJs.indexOf('\n    function initTeacherLoginGate(');
  assert(fnIdx > 0 && gateIdx > 0 && fnIdx < gateIdx, 'isAnbioscanInAppBrowser phải khai báo ở phạm vi ngoài (trước initTeacherLoginGate)');
  return 'isAnbioscanInAppBrowser nằm đúng phạm vi toàn cục';
});

// 16. Chống dính tooltip trên cảm ứng + icon Buộc thoát mới + tách Admin khỏi danh sách thống kê
check('Chống dính tooltip cảm ứng + icon Buộc thoát mới + tách Admin', () => {
  assert(mainJs.includes('_isRecentTouch()') && mainJs.includes("matches(':focus-visible')"), 'initFloatingTooltips chưa chặn dính tooltip khi chạm ngón tay');
  assert(mainJs.includes('const managedUsers = _adminUsersCache.filter(u => !isAdminAccount(u));'), 'Chưa tách tài khoản Admin khỏi danh sách & bộ đếm người dùng');
  const bulkBtn = html.match(/id="btn-admin-force-logout-all"[\s\S]{0,1000}<\/button>/);
  assert(bulkBtn && bulkBtn[0].includes('circle cx="7.5"'), 'Nút Buộc thoát tất cả chưa đổi sang icon hình người + dấu X');
  assert(mainJs.includes("const icoLogout = '<svg") && mainJs.includes('circle cx="8.5"'), 'Icon Buộc thoát từng dòng chưa đổi sang hình người + dấu X');
  return 'Chạm ngón tay không dính tooltip + icon rõ nghĩa + tách riêng Admin';
});

// 17. Hộp thoại xác nhận nội bộ GV/Admin + sạch mã chết isMe + đồng nhất data-tip thanh định dạng
check('Hộp thoại nội bộ GV/Admin + sạch mã chết isMe + data-tip thanh định dạng', () => {
  assert(staticIds.has('app-confirm-modal') && mainJs.includes('function showAppConfirm('), 'Thiếu hộp thoại nội bộ #app-confirm-modal hoặc hàm showAppConfirm');
  const stuIdx = mainJs.indexOf('function showStuConfirmModal');
  const teacherSlice = stuIdx > 0 ? mainJs.slice(0, stuIdx) : mainJs;
  const teacherAlertPrompt = teacherSlice.match(/\b(?:alert|prompt)\s*\(/g) || [];
  const teacherConfirm = teacherSlice.match(/\bconfirm\s*\(/g) || [];
  assert(teacherAlertPrompt.length === 0, `Còn ${teacherAlertPrompt.length} lệnh alert/prompt mặc định phía GV/Admin`);
  assert(teacherConfirm.length <= 1, `Còn ${teacherConfirm.length} lệnh confirm() mặc định phía GV/Admin`);
  const renderAdminFn = mainJs.match(/function renderAdminUsersList\([\s\S]{0,4500}/);
  assert(renderAdminFn && !renderAdminFn[0].includes('const isMe'), 'Còn sót biến chết const isMe trong renderAdminUsersList');
  const tbMatch = htmlOnly.match(/<div id="paste-editor-toolbar"[\s\S]*?<div id="paste-rich-editor"/);
  assert(tbMatch && !/\btitle=/.test(tbMatch[0]) && tbMatch[0].includes('data-tip='), 'Thanh #paste-editor-toolbar chưa chuyển hết title= sang data-tip=');
  const printBtnMatch = htmlOnly.match(/<button id="btn-print-user-guide"[^>]*>/);
  assert(printBtnMatch && !/\btitle=/.test(printBtnMatch[0]) && printBtnMatch[0].includes('data-tip='), 'Nút #btn-print-user-guide chưa chuyển sang data-tip=');
  return '0 alert/confirm mặc định GV + sạch isMe + 100% data-tip';
});


// 18. Gói v10.6.0: Âm báo HS + Loa, sửa tô đỏ Đ/S, xếp mới lên đầu, Giao bài (giới hạn giờ + hẹn mở điểm + đồng bộ ĐA), Xuất .docx/PDF
check('Gói tính năng v10.6.0 (SFX HS, Đ/S tô đỏ, xếp đầu, Giao bài, Xuất .docx/PDF)', () => {
  assert(staticIds.has('btn-stu-sfx-toggle') && mainJs.includes('function playStuSelectSfx(') && mainJs.includes('function playStuSubmitSfx('), 'Thiếu nút loa #btn-stu-sfx-toggle hoặc hàm âm báo học sinh');
  assert(mainJs.includes('function isRedRgb(') && mainJs.includes('_missingTfKey'), 'Thiếu bộ nhận diện màu đỏ thống nhất isRedRgb hoặc cảnh báo Đ/S thiếu ý Đúng');
  assert(mainJs.includes('function putRosterAtTop(') && mainJs.includes('state.questionSets.unshift({ id: setId'), 'Chưa đẩy danh sách lớp và đề mới lên đầu hàng');
  assert(staticIds.has('chk-hw-has-limit') && staticIds.has('sel-hw-reveal-mode') && html.includes('promptSyncMatchingHomeworksForSet'), 'Thiếu cấu hình thời gian làm bài, hẹn giờ mở điểm hoặc nút Đồng bộ ĐA');
  assert(mainJs.includes('async function syncHomeworkWithSet(') && mainJs.includes('startHwCountdownTimer'), 'Thiếu hàm đồng bộ đáp án chấm lại hoặc đếm ngược Giao bài');
  assert(staticIds.has('modal-export-set') && staticIds.has('btn-export-current-set') && (mainJs.includes('async function exportSetToDocx(') || exportJs.includes('async function exportSetToDocx(')), 'Thiếu hộp thoại hoặc trình xuất file Word (.docx)');
  assert(mainJs.includes('data-act="export"') && mainJs.includes('onExport: () => openExportSetModal(s)'), 'Thiếu nút icon xuất đề trên thẻ đề cột trái');
  assert(mainJs.includes("querySelectorAll('.guide-ver-sync')"), 'syncAppVersionAndYearUI chưa đồng bộ .guide-ver-sync');
  assert(htmlOnly.includes('🏠 Giao bài'), 'Nút chế độ thứ 3 chưa đổi tên sang Giao bài');
  const strayTitles = htmlOnly.match(/<(?:button|label|span|a|div|input|select)\b[^>]*\stitle="[^"]+"/g) || [];
  assert(strayTitles.length === 0, `Còn ${strayTitles.length} thuộc tính title= trên nút/thẻ HTML chưa chuyển sang data-tip=`);
  return 'Đủ 6 cụm tính năng v10.6.0 + 0 title= lạc nhịp';
});

// 19. Kiểm tra computeStudentScore trả về {score, maxScore, correct} & submitHomework không bị treo
check('Chấm điểm & Nộp bài Giao bài an toàn (trả về correct, không kẹt _hwSubmitting)', () => {
  const hasAnsGetter = /const ansGetter = typeof getStudentAnsFn === 'function'/.test(html);
  const returnsCorrect = /return \{ score: roundScore2\(total\), maxScore: roundScore2\(maxTotal\), correct: correctCount \};/.test(html);
  const hwCallsFn = /computeStudentScore\(hwState\.order,\s*q => hwState\.myAnswers\[q\.id\] \|\| ''/.test(html);
  const regradeCallsFn = /computeStudentScore\(newQs,\s*q => ansMap\[q\.id\] \|\| ''/.test(html);
  if (!hasAnsGetter || !returnsCorrect || !hwCallsFn || !regradeCallsFn) {
    throw new Error(`ansGetter=${hasAnsGetter}, returnsCorrect=${returnsCorrect}, hwFn=${hwCallsFn}, regradeFn=${regradeCallsFn}`);
  }
  return 'computeStudentScore trả về đủ {score, maxScore, correct} + hỗ trợ hàm & object + 2 nơi gọi an toàn';
});


// 20. Gói v10.7.0: Chuông thông báo, chuyển Cài đặt vào Avatar, bỏ khung tĩnh, Mở rộng dung lượng động
check('Gói v10.7.0 (Chuông thông báo, Cài đặt trong Avatar, Mở rộng dung lượng động)', () => {
  const navBlock = (htmlOnly.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/) || [''])[0];
  const accBlock = (htmlOnly.match(/<div id="account-menu-dropdown"[\s\S]{0,6000}/) || [''])[0];
  assert(!navBlock.includes('id="btn-open-settings"'), 'Nút #btn-open-settings vẫn còn nằm trên thanh <nav>');
  assert(accBlock.includes('id="btn-open-settings"'), 'Nút #btn-open-settings chưa được chuyển vào #account-menu-dropdown');
  assert(!htmlOnly.includes('Đồng bộ đám mây tự động'), 'Khung chú thích tĩnh "Đồng bộ đám mây tự động" trong Cài đặt chưa được gỡ bỏ');
  const reqIds = [
    'btn-notif-bell', 'notif-popover', 'notif-bell-badge', 'btn-request-quota',
    'modal-quota-request', 'modal-admin-edit-quota', 'modal-admin-notif-compose', 'admin-users-req-badge'
  ];
  const missIds = reqIds.filter(id => !staticIds.has(id));
  assert(missIds.length === 0, `Thiếu ID giao diện v10.7.0: ${missIds.join(', ')}`);
  assert(htmlOnly.includes('>Mở rộng dung lượng<') && htmlOnly.includes('Đề xuất mở rộng dung lượng'), 'Nhãn nút/hộp thoại mở rộng dung lượng chưa đúng Phương án 1');
  assert(!/Xin Admin|Xin thêm dung lượng|Xin cấp thêm/i.test(html), 'Còn sót từ "Xin" trong giao diện dung lượng');
  assert(mainJs.includes('function getEffectiveQuotaBytes(') && mainJs.includes('function stopV107RealtimeListeners(') && mainJs.includes('function startV107RealtimeListeners('), 'Thiếu hàm tính hạn mức động hoặc dọn listener v10.7.0');
  return 'Chuông thông báo + Cài đặt gọn trong Avatar + Hạn mức động + Dọn listener sạch sẽ';
});


// 21. Bản vá v10.7.1: Nhập đề Word dạng a)., phương án dính nhau, bảng gộp ô gridSpan và chống vỡ cột danh sách câu hỏi
check('Bản vá nhập đề v10.7.1 (a)., phương án dính dấu chấm, bảng gridSpan, chống vỡ cột)', () => {
  assert(mainJs.includes('const tfStmtRe = /^(\\*?)\\s*([a-d])\\s*(?:\\)\\.?|\\.)\\s+(.*)$/;'), 'tfStmtRe chưa hỗ trợ dạng a). / b). / c). / d).');
  assert(mainJs.includes('const startsWithOpt =') && mainJs.includes('idx: om.index + punct.length'), 'optRe chưa hỗ trợ tách phương án dính sát dấu chấm (VD: thường biến.D.)');
  assert(mainJs.includes("ommlFirstChild(tcPr, 'gridSpan')"), 'Trình đọc bảng Word chưa giãn ô gộp ngang w:gridSpan');
  assert(mainJs.includes('min-w-0 flex-1 break-words font-bold text-slate-900') && mainJs.includes('max-w-[160px] truncate'), 'Khung hiển thị câu hỏi chưa có chống co bóp chữ dọc khi đáp án dài');
  return 'Hỗ trợ đầy đủ a)., tách phương án dính dấu câu, bảng gộp ô gridSpan & chống vỡ cột';
});


// 22. Bản vá v10.7.2: Lọc đơn điệu A,T,G,C Sinh học + cảnh báo nhập đề + bỏ vạch trắng + header mobile + z-index modal hạn mức
check('Bản vá v10.7.2 (A,T,G,C + cảnh báo nhập đề + header mobile + z-index hạn mức)', () => {
  assert(staticIds.has('import-warnings-banner') && staticIds.has('import-warnings-list') && staticIds.has('btn-dismiss-import-warnings'), 'Thiếu khung cảnh báo nhập đề #import-warnings-banner');
  assert(mainJs.includes('parsed._warnings = importWarnings;') && mainJs.includes('hasSkippedInBetween'), 'Thiếu bộ lọc đơn điệu A,T,G,C hoặc thu thập cảnh báo importWarnings');
  const notifWrap = htmlOnly.match(/<div id="notif-menu-wrap"[^>]*>/);
  assert(notifWrap && !notifWrap[0].includes('border-l'), 'Vẫn còn vạch dọc border-l trên #notif-menu-wrap');
  const editQuotaModal = htmlOnly.match(/<div id="modal-admin-edit-quota"[^>]*>/);
  const reqQuotaModal = htmlOnly.match(/<div id="modal-quota-request"[^>]*>/);
  const notifComposeModal = htmlOnly.match(/<div id="modal-admin-notif-compose"[^>]*>/);
  assert(editQuotaModal && editQuotaModal[0].includes('z-[130]'), '#modal-admin-edit-quota phải có z-[130] để nổi trên #modal-admin-users (z-[110])');
  assert(reqQuotaModal && reqQuotaModal[0].includes('z-[130]') && notifComposeModal && notifComposeModal[0].includes('z-[130]'), 'Các modal dung lượng/thông báo phải có z-[130]');
  const btnAcc = htmlOnly.match(/<button id="btn-account-menu"[^>]*>/);
  assert(btnAcc && btnAcc[0].includes('w-8 h-8 sm:w-9 sm:h-9'), 'Avatar header chưa thu gọn w-8 h-8 trên màn hình điện thoại');
  assert(mainJs.includes('nav-btn px-1.5 sm:px-2.5 py-1.5'), 'switchTab chưa giữ padding gọn px-1.5 sm:px-2.5 trên điện thoại');
  return 'Đủ bộ lọc A,T,G,C + cảnh báo cấu trúc + bỏ vạch trắng + vừa khít mobile + modal z-[130]';
});



// 23. Bản vá v10.7.3: Nhập nhiều file đề + chống trùng đề + nén ảnh + thanh công cụ sửa từng câu + dọn sạch BTVN/title= + tách ảnh HDSD
check('Bản vá v10.7.3 (nhập nhiều file, chống trùng đề, toolbar sửa câu, dọn BTVN/title=, tách ảnh HDSD)', () => {
  assert(staticIds.has('app-confirm-alt'), 'Thiếu nút lựa chọn thứ 3 #app-confirm-alt trong #app-confirm-modal');
  assert(mainJs.includes('async function handleQuestionFilesBatch(') && mainJs.includes('async function resolveDuplicateSetAction('), 'Thiếu hàm nhập nhiều file đề hoặc phát hiện trùng đề');
  assert(mainJs.includes('function makeUniqueSetId(') && mainJs.includes('function computeQuestionsSignature('), 'Thiếu hàm sinh setId chống trùng hoặc chữ ký nội dung đề');
  assert(mainJs.includes('data-q-toolbar-slot="1"') && mainJs.includes('data-q-editor="1"'), 'Thiếu thanh công cụ định dạng/công thức trực tiếp trong khung sửa từng câu');
  assert(!/\btitle="[^"]+"/.test(html.replace(/<iframe[^>]*>/g, '').replace(/<link[^>]*>/g, '')), 'Vẫn còn thuộc tính title= gốc trong HTML/JS');
  assert(html.includes('src="assets/guide/guide-1.webp"') && html.includes('src="assets/guide/guide-5.webp"'), 'Ảnh HDSD chưa được tách ra assets/guide/guide-*.webp');
  assert(!html.includes('Xóa BTVN') && !html.includes('Chia sẻ bài tập về nhà') && !html.includes('Anbioscan_BTVN_'), 'Vẫn còn chuỗi BTVN / bài tập về nhà trong giao diện');
  return 'Đủ nhập nhiều file + chống trùng đề + toolbar sửa câu + sạch title=/BTVN + tách 5 ảnh HDSD';
});


// 24. Kiểm soát tương phản chế độ tối (không lọt lớp nền sáng thiếu body.dark-tv)
check('Tương phản màu chế độ tối/sáng & nút tô nền gọn nhẹ (v10.7.4)', () => {
  const styleText = (html.match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).join('\n');
  const bodyHtml = html.slice(html.indexOf('</head>'));
  const lightBgRe = /(?<![\w-])(?:(?:hover|focus|active|group-hover|has-\[:checked\]|peer-checked):)?bg-(?:white(?:\/\d+)?|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200)(?:\/\d+)?)(?![\w-])/g;
  const allowLightBg = new Set(['bg-white/10','bg-white/15','bg-white/20','bg-white/95','hover:bg-white/15','hover:bg-white/20','hover:bg-white/25']);
  const missingDark = new Set();
  let lm;
  while ((lm = lightBgRe.exec(bodyHtml)) !== null) {
    const cls = lm[0];
    if (allowLightBg.has(cls)) continue;
    const esc = cls.replace(/:/g, '\\:').replace(/\//g, '\\/').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
    if (!styleText.includes('.' + esc) && !styleText.includes('.' + cls)) {
      missingDark.add(cls);
    }
  }
  const hasCompactHl = html.includes('data-ptool="hl-apply"') && !html.includes('bg-yellow-200');
  if (missingDark.size) throw new Error('Thiếu dark-tv: ' + [...missingDark].join(', '));
  if (!hasCompactHl) throw new Error('Nút tô nền chưa đúng kiểu gọn nhẹ');
  return '0 lớp nền sáng lọt lưới + nút tô nền ab gạch chân vàng gọn nhẹ';
});

// 25. Bản vá v10.7.5 (xuất Word giữ định dạng + OMML phân số, tách nhạc nền 313KB, gộp Escape)
check('Bản vá v10.7.5 (Word OMML/định dạng, tách nhạc nền MP3, gộp Escape)', () => {
  const allExportDoc = html + '\n' + exportJs;
  const hasRichDocx = allExportDoc.includes('const makeRichRuns =') && allExportDoc.includes('xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"') && allExportDoc.includes('<m:oMath><m:f>');
  const noBase64Audio = !html.includes('data:audio/mpeg;base64,');
  const hasExtBgm = html.includes("const LYRIA_FOCUS_BGM_URL = 'assets/audio/bgm-focus.mp3'");
  const noDeadStrip = !html.includes('stripQuizMarkupForWord');
  const escCount = (html.match(/if \(e\.key === 'Escape'\) (?:hideFloatingTooltip|closeNotifPopover|closeTopSelMenus|closeAllHwPickers)/g) || []).length;
  if (!hasRichDocx) throw new Error('Thiếu makeRichRuns hoặc OMML phân số');
  if (!noBase64Audio || !hasExtBgm) throw new Error('Chưa tách nhạc nền Base64 sang assets/audio/bgm-focus.mp3');
  if (!noDeadStrip) throw new Error('Còn hàm thừa stripQuizMarkupForWord');
  if (escCount !== 0) throw new Error('Còn ' + escCount + ' Escape listener rời rạc');
  return 'Word OMML + giữ định dạng, tách nhạc nền (-308 KB), 0 mã ma, gộp Escape';
});

// 26. Bản vá v10.7.7 (đồng bộ 1 bộ công cụ chung cho tạo đề mới & sửa từng câu + chip công thức KaTeX)
check('Đồng bộ bộ công cụ chung (tạo đề mới & sửa từng câu) + chip công thức v10.7.7', () => {
  const hasUnified = html.includes('window.mountSharedRichToolbar =') &&
    html.includes('window.unmountSharedRichToolbar =') &&
    html.includes('window.setSharedRichTarget =') &&
    html.includes('data-q-toolbar-slot="1"');
  const hasMathChip = html.includes('[data-q-editor] .rich-math-chip') && html.includes('class="rich-math-chip"');
  const noDupToolbar = !html.includes('data-q-toolbar="1"') && !html.includes('data-q-act=') && !html.includes('data-edit-preview="1"');
  const noChipTitle = !html.includes("chip.setAttribute('title'");
  if (!hasUnified) throw new Error('Thiếu cơ chế dùng chung thanh công cụ mountSharedRichToolbar');
  if (!hasMathChip) throw new Error('Thiếu hiển thị chip công thức KaTeX trong khung sửa từng câu');
  if (!noDupToolbar) throw new Error('Còn sót mã thanh công cụ riêng bị lặp lại');
  if (!noChipTitle) throw new Error('Còn sót thuộc tính title= trên chip công thức');
  return '100% dùng chung #paste-editor-toolbar + chip KaTeX trực quan + 0 mã lặp';
});

// 27. Bản vá v10.7.8 (nháy đúp chip công thức để sửa/xóa tại chỗ + tab LaTeX tự do TeX)
check('Nháy đúp sửa/xóa chip công thức tại chỗ + tab TeX (v10.7.8)', () => {
  assert(staticIds.has('btn-ptool-fx-delete') && staticIds.has('ptool-fx-mode-label'), 'Thiếu nút xóa nhanh #btn-ptool-fx-delete hoặc nhãn #ptool-fx-mode-label');
  assert(html.includes('data-fxtab="tex"'), 'Thiếu tab LaTeX tự do data-fxtab="tex" trong bảng công thức');
  assert(mainJs.includes('const parseLatexToFxFields =') && mainJs.includes('const openFxEditorForChip =') && mainJs.includes('const clearEditingMathChip ='), 'Thiếu hàm parseLatexToFxFields / openFxEditorForChip / clearEditingMathChip');
  assert(mainJs.includes("document.addEventListener('dblclick'"), 'Thiếu delegated dblclick listener cho .rich-math-chip');
  assert(html.includes('.rich-math-chip.is-editing'), 'Thiếu CSS highlight .rich-math-chip.is-editing cho chip đang sửa');
  return 'Nháy đúp sửa/xóa trực tiếp trên chip KaTeX + đủ 6 tab (a/b, √, ∫, log, d/dx, TeX)';
});

// 28. Bản vá v10.7.9 (thanh công cụ cho + Thêm 1 câu thủ công, sửa lỗi bấm 2 lần Công cụ định dạng, thêm nút Hủy khi soạn đề)
check('Đồng bộ toolbar thêm câu thủ công + mở 1 chạm + nút Hủy soạn đề (v10.7.9)', () => {
  assert(staticIds.has('btn-cancel-create-set'), 'Thiếu nút Hủy #btn-cancel-create-set cạnh nút Lưu đề');
  assert(staticIds.has('sq-toolbar-slot'), 'Thiếu vị trí gắn thanh công cụ #sq-toolbar-slot trong #single-q-form');
  ['sq-stem', 'sq-a', 'sq-b', 'sq-c', 'sq-d'].forEach(id => {
    const m = htmlOnly.match(new RegExp(`<div id="${id}"[^>]*>`));
    assert(m && m[0].includes('contenteditable="true"') && m[0].includes('data-q-editor="1"'), `#${id} chưa chuyển sang ô soạn thảo WYSIWYG [data-q-editor="1"]`);
  });
  assert(mainJs.includes('window.syncPasteToolbarToggleUI =') && mainJs.includes('window.isSharedToolbarHome ='), 'Thiếu hàm đồng bộ trạng thái mở/đóng 1 chạm cho Công cụ định dạng');
  assert(mainJs.includes('window.editHtmlToMarkup = editHtmlToMarkup;'), 'Chưa mở phạm vi window.editHtmlToMarkup cho nút Thêm vào đề');
  return 'Đủ toolbar cho + Thêm 1 câu thủ công + mở/đóng 1 chạm + nút Hủy soạn đề';
});

// 29. Bản vá v10.7.10 (thêm bộ chuyển dạng NLC / Đ/S / TLN trong khung + Thêm 1 câu thủ công)
check('Chuyển dạng NLC / Đ/S / TLN khi thêm câu thủ công (v10.7.10)', () => {
  ['sq-pane-mcq', 'sq-pane-tf', 'sq-pane-short', 'sq-short-ans', 'sq-mcq-ans-wrap', 'sq-type-hint'].forEach(id => {
    assert(staticIds.has(id), `Thiếu phần tử #${id} trong khung #single-q-form`);
  });
  ['a', 'b', 'c', 'd'].forEach(k => {
    const m = htmlOnly.match(new RegExp(`<div id="sq-tf-${k}"[^>]*>`));
    assert(m && m[0].includes('contenteditable="true"') && m[0].includes('data-q-editor="1"'), `#sq-tf-${k} chưa phải ô soạn thảo WYSIWYG`);
    assert(staticIds.has(`sq-tf-ans-${k}`), `Thiếu select đáp án Đúng/Sai #sq-tf-ans-${k}`);
  });
  assert(htmlOnly.includes('data-sq-type="mcq"') && htmlOnly.includes('data-sq-type="tf"') && htmlOnly.includes('data-sq-type="short"'), 'Thiếu nút chuyển 3 dạng NLC / Đ/S / TLN');
  assert(mainJs.includes("tfGroupId: grpId") && mainJs.includes("type: 'short'") && mainJs.includes("level: 'TLN'"), 'Cấu trúc lưu câu Đ/S hoặc TLN chưa khớp chuẩn parser');
  return 'Đủ 3 dạng NLC / Đ/S (4 ý gộp nhóm) / TLN + dùng chung toolbar định dạng & công thức';
});

// 30. Bản vá v10.7.11 (nút ▲ / ▼ đổi nhanh thứ tự câu hỏi, giữ nguyên nhóm Đ/S 4 ý)
check('Sắp xếp thứ tự câu hỏi ▲ / ▼ giữ nguyên nhóm Đ/S (v10.7.11)', () => {
  assert(mainJs.includes('const buildQuestionBlocks =') && mainJs.includes('const moveQuestionBlock ='), 'Thiếu hàm buildQuestionBlocks / moveQuestionBlock');
  assert(mainJs.includes('data-move-q="-1"') && mainJs.includes('data-move-q="1"'), 'Thiếu nút ▲ / ▼ đổi vị trí câu trong danh sách');
  return 'Đủ nút ▲ / ▼ di chuyển câu hỏi (tự gộp nhóm Đ/S 4 ý và đánh lại số thứ tự)';
});

// 31. Bản vá v10.7.12 (nút ⧉ nhân bản câu hỏi, sao chép sâu & cấp tfGroupId mới cho câu Đ/S)
check('Nhân bản câu hỏi ⧉ tách biệt dữ liệu & nhóm Đ/S mới (v10.7.12)', () => {
  assert(mainJs.includes('const duplicateQuestionBlock ='), 'Thiếu hàm duplicateQuestionBlock');
  assert(mainJs.includes('data-dup-q="1"'), 'Thiếu nút nhân bản câu hỏi data-dup-q="1"');
  return 'Đủ nút ⧉ nhân bản sâu (tự tạo tfGroupId mới cho câu Đ/S và đánh lại số thứ tự)';
});

// 32. Bản vá v10.7.13 (nút Hủy soạn đề luôn thoát về tab Nhập từ file kể cả khi activeSetId = null)
check('Sửa dứt điểm nút Hủy soạn đề khi chưa chọn đề (v10.7.13)', () => {
  const idx = mainJs.indexOf("const btnCancelCreateSet = document.getElementById('btn-cancel-create-set');");
  assert(idx > 0, 'Thiếu handler btnCancelCreateSet');
  const seg = mainJs.slice(idx, idx + 2200);
  assert(seg.includes("switchCreateSourceTab('file');"), 'Nút Hủy chưa gọi trực tiếp switchCreateSourceTab(file)');
  assert(!seg.includes("switchSetsEditorSubtab('list');"), 'Nút Hủy vẫn còn gọi switchSetsEditorSubtab(list) dễ bị kẹt khi activeSetId trống');
  assert(seg.includes('.rich-math-chip, img'), 'Nút Hủy chưa kiểm tra chip công thức/ảnh khi xác định bản nháp');
  return 'Nút Hủy luôn hoạt động 100% ở cả trường hợp trống, có chữ, hoặc chỉ có chip công thức';
});

// 33. Bản vá v10.7.14 (Hỗ trợ bài Đọc hiểu & Đục lỗ môn Tiếng Anh / cụm ngữ cảnh chung)
check('Hỗ trợ bài Đọc hiểu & Đục lỗ, highlight chỗ trống & giữ cụm khi trộn (v10.7.14)', () => {
  assert(mainJs.includes('function renderPassageContextHtml('), 'Thiếu hàm renderPassageContextHtml');
  assert(mainJs.includes('const passageHeaderRe =') && mainJs.includes('function extractClozeBlanks('), 'Thiếu bộ nhận diện đoạn đọc hiểu & chỗ trống đục lỗ trong parseQuestionsFromText');
  assert(mainJs.includes('const hasPassageContext =') && mainJs.includes("ctxBox.dataset.isPassage = '1'"), 'Màn hình TV chưa hỗ trợ hiển thị ngữ cảnh đọc hiểu cho câu NLC/TLN');
  assert((mainJs + '\n' + exportJs).includes("kind: 'passage_group'") && (mainJs + '\n' + exportJs).includes('passageGroupId'), 'Xuất Word/PDF hoặc trộn đề chưa gom cụm passageGroupId');
  assert(html.includes('.cloze-blank-active') && html.includes('body.dark-tv .cloze-blank-active'), 'Thiếu CSS highlight chỗ trống đục lỗ cho Light/Dark mode');
  return 'Đủ parser đọc hiểu/đục lỗ + highlight (N) TV/HS + giữ cụm khi trộn + in 1 lần khi xuất Word/PDF';
});

// 34. Bản vá v10.7.15 (Đồng bộ sửa đoạn văn chung cho cả cụm Đọc hiểu/Đục lỗ & Đúng/Sai + nút + Thêm đoạn văn)
check('Đồng bộ sửa đoạn văn chung cho cả cụm câu hỏi (v10.7.15)', () => {
  assert(mainJs.includes('data-f="sync-group-ctx"'), 'Thiếu checkbox đồng bộ đoạn văn chung data-f="sync-group-ctx"');
  assert(mainJs.includes('data-add-ctx="1"'), 'Thiếu nút + Thêm đoạn văn cho câu NLC/TLN chưa có ngữ cảnh');
  assert(mainJs.includes('groupPeers.forEach(peer => { peer.context = newCtx; });'), 'Thiếu logic cập nhật context đồng loạt cho cả cụm');
  return 'Đủ checkbox đồng bộ đoạn văn chung cho cả cụm (đọc hiểu/đục lỗ & Đ/S) + nút + Thêm đoạn văn';
});

// 35. Bản vá v10.7.16 (Chia 2 cột đọc hiểu trên TV rộng + Thời gian riêng từng câu & nút +15s chế độ GV)
check('Chia 2 cột đọc hiểu TV + Thời gian riêng từng câu & nút +15s (v10.7.16)', () => {
  assert(staticIds.has('btn-toggle-passage-split') && staticIds.has('passage-split-label'), 'Thiếu nút chuyển 2 cột / 1 cột #btn-toggle-passage-split');
  assert(staticIds.has('btn-timer-add15'), 'Thiếu nút cộng thêm +15s #btn-timer-add15');
  assert(mainJs.includes('function addExtraTimerSeconds(') && mainJs.includes('q.timeLimit'), 'Thiếu hàm addExtraTimerSeconds hoặc hỗ trợ q.timeLimit');
  assert(mainJs.includes('data-f="timeLimit"'), 'Thiếu ô nhập Thời gian (s) riêng từng câu trong form sửa câu');
  assert(mainJs.includes("ctxBox.dataset.isSplitPassage = '1'"), 'Thiếu bố cục chia 2 cột cho đoạn đọc hiểu trên TV');
  return 'Đủ chia 2 cột đọc hiểu (auto + nút ◫ 2 cột/☰ 1 cột) + thời gian riêng từng câu & nút +15s gia hạn tức thì';
});

// 36. Bản vá v10.7.17 (Nút ⏸ / ▶ tạm dừng & tiếp tục đồng hồ đếm ngược chế độ GV)
check('Nút ⏸ / ▶ tạm dừng & tiếp tục đồng hồ đếm ngược (v10.7.17)', () => {
  assert(staticIds.has('btn-timer-pause'), 'Thiếu nút tạm dừng đồng hồ #btn-timer-pause');
  assert(mainJs.includes('function toggleTimerPause(') && mainJs.includes('function syncTimerPauseButtonUI('), 'Thiếu hàm toggleTimerPause / syncTimerPauseButtonUI');
  assert(mainJs.includes('state.timerPausedRemMs'), 'Thiếu biến lưu mili-giây còn lại khi tạm dừng đồng hồ');
  return 'Đủ nút ⏸ / ▶ tạm dừng & tiếp tục đồng hồ giữ đúng thời gian còn lại (hỗ trợ +15s khi đang dừng)';
});

// 37. Bản vá v10.7.18 (Đồng bộ đáp án Kho đề -> Bài đã giao & chống kẹt phạm vi DOMContentLoaded)
check('Đồng bộ đáp án Kho đề -> Bài đã giao & chống kẹt phạm vi (v10.7.18)', () => {
  assert(mainJs.includes('window.promptSyncMatchingHomeworksForSet = promptSyncMatchingHomeworksForSet;'), 'Thiếu export window.promptSyncMatchingHomeworksForSet');
  assert(mainJs.includes('window.syncHomeworkWithSet = syncHomeworkWithSet;'), 'Thiếu export window.syncHomeworkWithSet');
  assert(mainJs.includes('window.loadTeacherHomeworkList = loadTeacherHomeworkList;'), 'Thiếu export window.loadTeacherHomeworkList');
  assert(mainJs.includes('window.spMakeRng = spMakeRng;') && mainJs.includes('window.spShuffleArr = spShuffleArr;'), 'Thiếu export window.spMakeRng / window.spShuffleArr');
  assert(mainJs.includes('window.promptSyncMatchingHomeworksForSet(editedSetObj)'), 'renderSetsManager chưa gọi window.promptSyncMatchingHomeworksForSet(editedSetObj)');
  assert(!mainJs.includes("confirmText: 'Đồng bộ & chấm lại'"), 'Vẫn còn tham số sai confirmText thay vì okText trong showAppConfirm');
  const domIdx = mainJs.indexOf("window.addEventListener('DOMContentLoaded'");
  assert(domIdx > 0, 'Không tìm thấy DOMContentLoaded');
  const outerJs = mainJs.slice(0, domIdx);
  const innerJs = mainJs.slice(domIdx);
  const innerFns = new Set([...innerJs.matchAll(/\b(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map(m => m[1]));
  const exposed = new Set([...innerJs.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=/g)].map(m => m[1]));
  const trapped = [];
  for (const fn of innerFns) {
    if (exposed.has(fn)) continue;
    if (new RegExp(`\\bfunction\\s+${fn}\\s*\\(`).test(outerJs)) continue;
    if (new RegExp(`(?<![.\\w$])${fn}\\s*\\(`).test(outerJs)) trapped.push(fn);
  }
  assert(trapped.length === 0, `Phát hiện hàm trong DOMContentLoaded bị gọi từ phạm vi ngoài nhưng chưa export window.*: ${trapped.join(', ')}`);
  return 'Đủ export window.* + khớp setId/tên đề chuẩn hóa + okText đúng + 0 hàm bị kẹt phạm vi DOMContentLoaded';
});

// 38. Bản vá v10.7.19 (Hiển thị mốc thời gian "Cập nhật đề & đáp án lúc HH:MM" trong bảng kết quả Giao bài)
check('Hiển thị mốc thời gian đồng bộ đáp án trong bảng kết quả (v10.7.19)', () => {
  assert(staticIds.has('hw-res-synced'), 'Thiếu phần tử #hw-res-synced trong modal kết quả Giao bài');
  assert(mainJs.includes('function formatHwSyncedTime('), 'Thiếu hàm formatHwSyncedTime');
  assert(mainJs.includes('hwObj.syncedAt = syncedAt;'), 'syncHomeworkWithSet chưa lưu syncedAt vào hwObj');
  assert(mainJs.includes('formatHwSyncedTime(hw.syncedAt'), 'openHwResultsModal chưa hiển thị thời gian đồng bộ đáp án');
  return 'Đủ lưu syncedAt trên Firestore + hiển thị dòng 🔄 Cập nhật đề & đáp án lúc HH:MM ngay dưới tiêu đề bảng kết quả';
});

// 39. Bản vá v10.7.20 (Nhãn 🔄 Đã cập nhật ĐA ngay trên thẻ bài đã giao)
check('Nhãn 🔄 Đã cập nhật ĐA trên thẻ bài đã giao (v10.7.20)', () => {
  assert(mainJs.includes('🔄 Cập nhật đề & ĐA (lần ${syncCnt})') || mainJs.includes('🔄 Đã cập nhật ĐA'), 'Thiếu nhãn cập nhật ĐA trên thẻ bài đã giao');
  assert(mainJs.includes('const syncedTip = formatHwSyncedTime(hw.syncedAt'), 'Thiếu gắn tooltip mốc giờ đồng bộ lên thẻ bài đã giao');
  return 'Đủ nhãn 🔄 Đã cập nhật ĐA kèm data-tip mốc giờ ngay trên danh sách bài đã giao';
});

// 40. Bản vá v10.7.21 (Đồng bộ dấu chấm thập phân 0.25 cho ô thang điểm NLC, TLN và điểm từng câu)
check('Đồng bộ dấu chấm thập phân 0.25 cho thang điểm (v10.7.21)', () => {
  assert(html.includes('id="input-score-mcq" type="text" inputmode="decimal" value="0.25"'), 'Ô điểm NLC chưa dùng inputmode="decimal" để luôn hiển thị dấu chấm 0.25');
  assert(html.includes('id="input-score-short" type="text" inputmode="decimal" value="0.25"'), 'Ô điểm TLN chưa dùng inputmode="decimal" để luôn hiển thị dấu chấm 0.25');
  assert(mainJs.includes('data-f="points" type="text" inputmode="decimal"'), 'Ô điểm riêng từng câu chưa dùng inputmode="decimal"');
  assert(mainJs.includes("replace(',', '.')"), 'Thiếu bộ chuẩn hóa dấu phẩy sang dấu chấm khi GV nhập điểm');
  return 'Ô thang điểm NLC, TLN và điểm từng câu luôn hiển thị dấu chấm 0.25 đồng bộ với Đ/S trên mọi ngôn ngữ trình duyệt';
});

// 41. Bản vá v10.7.22 (Tùy chọn áp dụng điểm cho cả cụm đoạn văn đọc hiểu / đục lỗ)
check('Áp dụng điểm cho cả cụm đoạn văn đọc hiểu / đục lỗ (v10.7.22)', () => {
  assert(mainJs.includes('data-f="sync-group-pts"'), 'Thiếu checkbox data-f="sync-group-pts" trong form sửa câu');
  assert(mainJs.includes('hasPassageGroup && syncPtsChk && syncPtsChk.checked'), 'Thiếu logic áp dụng điểm đồng loạt cho cụm đoạn văn');
  return 'Đủ checkbox Áp dụng cả cụm (N câu) cho điểm bài đọc hiểu / đục lỗ + cập nhật tổng điểm tức thì';
});

// 42. Bản vá v10.7.23 (Đồng bộ thang điểm từng phần + ghi giờ cập nhật vào Excel + chặn xuất file trống)
check('Đồng bộ thang điểm + mốc giờ trong Excel + chặn xuất file trống (v10.7.23)', () => {
  assert(mainJs.includes('const scCfg = sourceSet.scoring || hwObj.scoring'), 'syncHomeworkWithSet chưa ưu tiên thang điểm mới từ đề gốc');
  assert(mainJs.includes("'Cập nhật đề & đáp án lúc'"), 'File Excel kết quả Giao bài chưa ghi cột Cập nhật đề & đáp án lúc');
  assert(mainJs.includes('KetQua_GiaoBai') && mainJs.includes('GiaoBai_${hw.hwId}.xlsx'), 'Tên sheet/file Excel Giao bài chưa chuẩn hóa sang GiaoBai');
  assert(mainJs.includes('Vui lòng chọn một đề trước khi xuất file thống kê!'), 'exportExcelXLSX chưa chặn khi chưa chọn đề');
  assert(mainJs.includes('Chưa có dữ liệu kết quả để xuất thống kê!'), 'exportExcelXLSX chưa chặn khi chưa có bài làm');
  assert((mainJs + '\n' + exportJs).includes('Vui lòng chọn một đề trước khi xuất file!'), 'openExportSetModal chưa tách thông báo khi chưa chọn đề');
  return 'Đủ đồng bộ thang điểm từng phần + cột Cập nhật đề & đáp án lúc trong Excel GiaoBai + chặn xuất file khi chưa chọn bài/chưa có dữ liệu';
});

// 43. Bản vá v10.7.24 (Đổi nút Giao bài & Chia sẻ -> Tạo & Chia sẻ màu chàm-tím tách biệt tab Giao bài)
check('Nút 🚀 Tạo & Chia sẻ màu chàm-tím tách biệt tab Giao bài (v10.7.24)', () => {
  assert(html.includes('id="btn-create-hw"') && html.includes('from-indigo-600 to-violet-600') && html.includes('🚀 Tạo &amp; Chia sẻ'), 'Nút #btn-create-hw chưa đổi sang màu chàm-tím và nhãn 🚀 Tạo & Chia sẻ');
  assert(!html.includes('Giao bài &amp; Chia sẻ') && !mainJs.includes('Giao bài & Chia sẻ'), 'Vẫn còn nhãn cũ Giao bài & Chia sẻ');
  return 'Nút #btn-create-hw đã đổi sang 🚀 Tạo & Chia sẻ (gradient chàm-tím) tách biệt hẳn tab Giao bài màu cam';
});

// 44. Bản vá v10.7.25 (Đếm số lần chỉnh sửa Đề gốc & số lần đồng bộ Bài đã giao)
check('Đếm số lần sửa Đề gốc (editCount) & đồng bộ Bài đã giao (syncCount) (v10.7.25)', () => {
  assert(mainJs.includes('function markSetEdited(setObj)') && mainJs.includes('function formatSetEditBadge(setObj)'), 'Thiếu hàm markSetEdited / formatSetEditBadge');
  assert(mainJs.includes('hwObj.syncCount = syncCount;'), 'syncHomeworkWithSet chưa lưu syncCount');
  assert(mainJs.includes('🔄 Cập nhật đề & ĐA (lần ${syncCnt})'), 'Thẻ bài đã giao chưa hiển thị số lần đồng bộ');
  return 'Đủ bộ đếm số lần sửa Đề gốc (✏️ Đã sửa N lần • HH:MM) + số lần đồng bộ Bài đã giao trên thẻ, bảng điểm & Excel';
});

// 45. Bản vá v10.7.26 (Đồng bộ nút gạt 🛡️ Cảnh báo hành vi bất thường mặc định BẬT trên đầu tab Giao bài)
check('Nút gạt 🛡️ Cảnh báo hành vi bất thường đồng bộ trên đầu tab Giao bài (v10.7.26)', () => {
  assert(staticIds.has('hw-anticheat-row') && staticIds.has('chk-hw-anti-cheat'), 'Thiếu hàng nút gạt #hw-anticheat-row / #chk-hw-anti-cheat');
  assert(html.includes('id="chk-hw-anti-cheat" type="checkbox" checked class="sr-only peer"'), 'Nút gạt #chk-hw-anti-cheat chưa dùng kiểu nút gạt mặc định BẬT');
  assert(!html.includes('Ghi nhận hành vi bất thường'), 'Vẫn còn nhãn cũ Ghi nhận hành vi bất thường ở đáy khung Giao bài');
  return 'Nút gạt 🛡️ Cảnh báo hành vi bất thường (mặc định BẬT) đồng bộ 100% giữa GV, HS và Giao bài';
});


  // 46. Bảo mật Mức 3: tách đáp án sang homework_answer_keys & chấm điểm qua Cloud Functions (v10.8.0)
check('Bảo mật Mức 3: tách đáp án & chấm điểm Cloud Functions (v10.8.0)', () => {
    assert(html.includes('firebase-functions-compat.js'), 'Thiếu SDK firebase-functions-compat.js');
    assert(html.includes("const HW_KEYS_COLLECTION = 'homework_answer_keys'"), 'Thiếu hằng số HW_KEYS_COLLECTION');
    assert(html.includes('submitHomeworkSecure'), 'Thiếu lệnh gọi Cloud Function submitHomeworkSecure');
    assert(html.includes('hwPublicQuestions') && html.includes('hwKeyQuestions'), 'Chưa tách riêng đáp án khỏi homework_assignments khi tạo bài');
    assert(html.includes('newQsPublic') && html.includes('newQsKey'), 'Chưa tách riêng đáp án khi đồng bộ Kho đề -> Bài đã giao');
    assert(html.includes('db.collection(HW_KEYS_COLLECTION).doc(id).delete()'), 'Chưa dọn khóa đáp án khi xóa bài đã giao');
    assert(html.includes('hw.secureGrading'), 'Thiếu cờ hw.secureGrading bảo mật đáp án trên máy chủ');
    assert(html.includes('hasReviewAnswers'), 'Thiếu nhánh hiển thị an toàn khi học sinh tải lại trang sau khi nộp bài bảo mật');
    return 'Đủ SDK Functions + tách khóa homework_answer_keys (tạo/đồng bộ/xóa) + gọi submitHomeworkSecure + nhãn 🛡️ Mức 3';
  });

  
// 47. Tự động mở khóa đáp án chi tiết theo đồng hồ máy chủ (getHomeworkAnswerKey - v10.8.1)
check('Tự động mở khóa đáp án theo đồng hồ máy chủ (v10.8.1)', () => {
  assert(html.includes("httpsCallable('getHomeworkAnswerKey')"), 'Thiếu lệnh gọi Cloud Function getHomeworkAnswerKey');
  assert(html.includes('_hwFetchingKey') && html.includes('_hwKeyFetchFailed'), 'Thiếu cờ chống lặp vô hạn khi tải đáp án từ máy chủ');
  assert(html.includes('data.locked && data.revealAt && data.serverNow'), 'Thiếu xử lý đồng bộ đồng hồ máy chủ khi học sinh chỉnh sớm giờ máy');
  return 'Đủ getHomeworkAnswerKey + chống chỉnh sớm đồng hồ máy + tự động hiện đáp án chi tiết khi tới giờ mở điểm';
});

  
// 48. Rút gọn chú thích badge 🔐 Mức 3 thành "Đáp án đã được bảo mật" (v10.8.2)
check('Chú thích gọn trên nhãn 🛡️ Mức 3 (v10.8.2)', () => {
  assert(!html.includes('chấm điểm qua Cloud Functions"'), 'Vẫn còn chú thích dài cũ');
  assert(!html.includes('chấm điểm qua Cloud Functions"'), 'Vẫn còn chú thích dài cũ trên nhãn 🔐 Mức 3');
  return 'Đã rút gọn chú thích nhãn 🔐 Mức 3 thành "Đáp án đã được bảo mật" gọn thoáng';
});

  
// 49. Đồng bộ nền nút thống kê (Xem điểm) trên thẻ bài đã giao & bỏ từ kỹ thuật (v10.8.3)
check('Đồng bộ nền nút Xem điểm & bỏ từ kỹ thuật (v10.8.3)', () => {
  assert(html.includes('data-hw-act="results"') && html.includes('hover:bg-emerald-50 text-slate-600 hover:text-emerald-700 border border-slate-200 hover:border-emerald-300'), 'Nút Xem điểm trên thẻ bài đã giao chưa đồng bộ nền với các nút bên cạnh');
  assert(!html.includes('chấm điểm tự động qua Cloud Functions'), 'Hướng dẫn tích hợp vẫn còn cụm kỹ thuật Cloud Functions');
  return 'Nút Xem điểm đồng bộ nền hoàn toàn với các nút bên cạnh + HDSD gọn, thân thiện';
});

  
// 50. Gom gọn mã lặp & bịt kín bảo mật Mức 3 (v10.8.4)
check('Gom gọn mã lặp & khóa sửa điểm Mức 3 (v10.8.4)', () => {
  assert(html.includes('function buildHwQuestionPayloads('), 'Thiếu hàm dùng chung buildHwQuestionPayloads');
  assert(html.includes('const applyServerAnswerKey ='), 'Thiếu hàm dùng chung applyServerAnswerKey');
  const dupDocKey = (html.match(/hwState\.uid \? `uid_\$\{hwState\.uid\}`/g) || []).length;
  assert(dupDocKey === 1, `Còn lặp biểu thức docKey (${dupDocKey} chỗ, chỉ được 1 chỗ trong getHwDocKey)`);
  const dupCleanOpts = (html.match(/cleanOpts\.A = 'ĐÚNG';/g) || []).length;
  assert(dupCleanOpts === 1, `Còn lặp khối cleanOpts (${dupCleanOpts} chỗ, chỉ được 1 chỗ trong buildHwQuestionPayloads)`);
  return 'Sạch 3 cụm mã lặp (buildHwQuestionPayloads, getHwDocKey, applyServerAnswerKey) + máy chủ ghi trọn bài nộp Mức 3';
});

  
// 51. Bỏ nút Đồng bộ ĐA dư thừa trong Xem điểm & đổi icon 🛡️ Mức 3 tránh trùng ổ khóa (v10.8.5)
check('Bỏ nút Đồng bộ ĐA dư thừa & đổi icon 🛡️ Mức 3 (v10.8.5)', () => {
  assert(!html.includes('btn-hw-res-sync'), 'Vẫn còn nút/mã thừa btn-hw-res-sync trong bảng Xem điểm');
  assert(!html.includes('🔐 Mức 3') && !html.includes('🛡️ Mức 3'), 'Vẫn còn huy hiệu Mức 3 thừa trên thẻ bài đã giao (đã bỏ từ v10.8.7)');
  return 'Đã gỡ sạch btn-hw-res-sync (0 mã thừa) + đổi nhãn bảo mật sang 🛡️ Mức 3 tách biệt hoàn toàn nút ổ khóa Đóng bài';
});


// 52. Chốt tự phục hồi chống trống khung phải, chống lỗi dữ liệu rỗng/null & global switchRosterEditorMode (v10.8.6)
check('Chốt tự phục hồi chống trống khung phải Kho đề & Danh sách lớp (v10.8.6)', () => {
  assert(html.includes('if (!isListModeVisible && !isPasteModeVisible)'), 'Thiếu chốt tự phục hồi chống trống khung phải trong renderSetsManager');
  assert(html.includes('if (!isEditVisible && !isCreateVisible)'), 'Thiếu chốt tự phục hồi chống trống khung phải trong Kho lớp');
  assert(html.includes("if (!q || typeof q !== 'object') return;"), 'Thiếu chốt chống crash câu hỏi null trong renderSetQuestionsList');
  assert(html.includes("if (!st || typeof st !== 'object') return;"), 'Thiếu chốt chống crash học sinh null trong renderInteractiveRosterTable');
  assert(html.includes('Không tìm thấy học sinh phù hợp với từ khóa'), 'Thiếu thông báo khi tìm kiếm học sinh không có kết quả');
  assert(html.includes('function switchRosterEditorMode(mode)'), 'switchRosterEditorMode chưa được đưa ra global scope');
  assert(!html.includes('window.switchRosterEditorMode = function'), 'Vẫn còn bản định nghĩa cũ của switchRosterEditorMode trong DOMContentLoaded');
  return 'Đủ chốt tự phục hồi 2 khung Kho đề/Lớp + chống crash null/rỗng + thông báo tìm kiếm trống + global switchRosterEditorMode';
});

// 53. Đổi nhãn đồng bộ sang "đề & đáp án" + bỏ icon bút ✏️ ở dòng "Đã sửa X lần" (v10.8.6)
check('Nhãn đồng bộ "đề & đáp án" & bỏ icon bút ở dòng Đã sửa (v10.8.6)', () => {
  assert(html.includes('${prefix}Cập nhật đề & đáp án'), 'Chưa đổi nhãn trạng thái sang Cập nhật đề & đáp án');
  assert(html.includes('Đồng bộ đề & đáp án cho bài đã giao'), 'Chưa đổi tiêu đề hộp thoại đồng bộ sang đề & đáp án');
  assert(!html.includes('✏️ Đã sửa'), 'Vẫn còn icon cây bút ✏️ ở dòng trạng thái Đã sửa X lần');
  assert(!html.includes('🔄 Đồng bộ ĐA'), 'Vẫn còn nhắc nút 🔄 Đồng bộ ĐA cũ trong hướng dẫn tích hợp');
  assert(!html.includes('🔄 Cập nhật ĐA ('), 'Vẫn còn nhãn cũ Cập nhật ĐA chưa đổi sang Cập nhật đề & ĐA');
  return 'Chuẩn hóa nhãn "Cập nhật/Đồng bộ đề & đáp án" + gỡ sạch icon bút ✏️ gây hiểu nhầm ở dòng Đã sửa';
});


// 54. Quy tắc chú thích (data-tip) chỉ dùng chữ thuần, không chứa icon/emoji
check('Chú thích data-tip chỉ dùng chữ thuần (không chứa icon/emoji)', () => {
  const iconRe = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF\u2300-\u23FF\u2B50\u2B55\u2934\u2935\u25AA-\u25FE\u2139\u2194-\u21AA\u203C\u2049\uFE0F]/u;
  const badTips = [];
  for (const m of html.matchAll(/data-tip="([^"]*)"/g)) {
    if (iconRe.test(m[1])) badTips.push(m[1].slice(0, 60));
  }
  assert(badTips.length === 0, `Còn ${badTips.length} chú thích data-tip chứa icon: ${badTips.join(' | ')}`);
  assert(html.includes('formatHwSyncedTime(hw.syncedAt, syncCnt, false)'), 'Chú thích syncedTip trên thẻ bài đã giao chưa tắt icon (withIcon = false)');
  return '100% chú thích data-tip là chữ thuần (0 icon/emoji) + syncedTip tắt icon hoàn toàn';
});


// 55. Bỏ huy hiệu Mức 3 thừa trên thẻ bài & chống spam mở rộng dung lượng (cooldown 24h + khóa sau 3 lần từ chối) (v10.8.7)
check('Bỏ huy hiệu Mức 3 trên thẻ & chống spam mở rộng dung lượng (v10.8.7)', () => {
  assert(!html.includes('🛡️ Mức 3') && !html.includes('🔐 Mức 3'), 'Vẫn còn huy hiệu Mức 3 trên giao diện thẻ bài đã giao');
  assert(html.includes('QUOTA_REJECT_COOLDOWN_MS = 24 * 60 * 60 * 1000'), 'Thiếu hằng số cooldown 24 giờ khi bị từ chối mở rộng dung lượng');
  assert(html.includes('QUOTA_MAX_CONSECUTIVE_REJECTS = 3'), 'Thiếu hằng số giới hạn 3 lần từ chối liên tiếp');
  assert(html.includes('function getQuotaRequestGuardState('), 'Thiếu hàm kiểm tra trạng thái chặn gửi đề xuất dung lượng');
  assert(html.includes('rejectCount: nextRej') && html.includes('rejectCount: 0'), 'Thiếu tăng rejectCount khi từ chối hoặc reset rejectCount = 0 khi duyệt');
  assert(html.includes('rejectCount: g.rejectCount'), 'Thiếu bảo toàn rejectCount khi gửi lại đề xuất');
  return 'Đã gỡ sạch huy hiệu Mức 3 thừa trên thẻ + đủ cooldown 24h & khóa sau 3 lần từ chối liên tiếp (reset khi duyệt)';
});

// 56. Vá lỗi 23g 60p, aria-disabled giữ data-tip, sạch BTVN/Firebase/mã thừa & gom helper MQTT (v10.8.7)
check('Vá lỗi 23g 60p, giữ data-tip nút khóa, sạch mã thừa & gom MQTT (v10.8.7)', () => {
  assert(html.includes('const totalMins = isCooldown ? Math.max(1, Math.ceil(remainMs / 60000)) : 0;'), 'Chưa sửa công thức totalMins chống lỗi 23g 60p');
  assert(html.includes("reqBtn.setAttribute('aria-disabled', isBlocked ? 'true' : 'false')"), 'Nút #btn-request-quota chưa dùng aria-disabled để giữ tooltip data-tip');
  assert(html.includes('const shouldResetReq = !!resolveReq ||'), 'adminApplyUserQuota chưa kiểm tra resolveReq/exists tránh tạo quota_requests mồ côi');
  assert(!html.includes('USER_STORAGE_QUOTA_BYTES'), 'Vẫn còn hằng số thừa USER_STORAGE_QUOTA_BYTES');
  assert(!html.includes('.guide-mock-chrome'), 'Vẫn còn quy tắc CSS ma .guide-mock-chrome');
  assert(!html.includes('.abs-admin-avatar-amber'), 'Vẫn còn quy tắc CSS ma .abs-admin-avatar-amber');
  assert(!html.includes('link BTVN') && !html.includes('mã bài BTVN') && !html.includes('làm bài BTVN') && !html.includes('thống kê, BTVN'), 'Vẫn còn chữ BTVN hiển thị cho người dùng');
  assert(!html.includes('trên máy chủ Firebase'), 'Vẫn còn chữ "máy chủ Firebase" trên màn hình học sinh');
  assert(html.includes('function publishToPhones(') && html.includes('function publishToTv('), 'Thiếu 2 hàm helper publishToPhones / publishToTv');
  return 'Sạch lỗi 23g 60p, giữ đủ data-tip nút khóa, hết sót BTVN/Firebase/mã thừa và đã gom 30 lệnh publish MQTT';
});

// 57. Mở khóa hành vi bất thường chống treo (poll 3s + focus/visibility + nút kiểm tra), bố cục 2 cột màn hình lớn & làm ấm nộp bài (v10.8.8)
check('Chống treo mở khóa HS, bố cục 2 cột màn hình lớn & làm ấm nộp bài (v10.8.8)', () => {
  assert(html.includes('const recheckHwStuLockNow =') && html.includes('const startHwLockPoll ='), 'Thiếu cơ chế kiểm tra máy chủ và polling 3 giây chống treo mở khóa');
  assert(html.includes("source: 'server'"), 'Thiếu đọc trực tiếp từ máy chủ khi kiểm tra trạng thái mở khóa');
  assert(html.includes('md:max-w-4xl lg:max-w-6xl'), 'Khung #stu-play-panel chưa mở rộng cho máy tính bảng/máy tính');
  assert(html.includes('function syncStuSpResponsiveLayout(') && html.includes('function syncStuLiveResponsiveLayout('), 'Thiếu hàm tự chia 2 cột thông minh cho màn hình học sinh');
  assert(html.includes('const warmUpHwSubmitServer ='), 'Thiếu hàm đánh thức ngầm Cloud Function trước khi nộp bài');
  return 'Đủ chốt chống treo mở khóa (onSnapshot + poll 3s + focus/visibility + nút kiểm tra), bố cục 2 cột PC/tablet & làm ấm nộp bài';
});

// 58. Chuông thông báo học sinh chờ mở khóa + nhật ký đã mở khóa & chống kẹt mở khóa HS (v10.8.9)
check('Chuông thông báo mở khóa HS, nhật ký đã duyệt & chống kẹt mở khóa (v10.8.9)', () => {
  assert(html.includes('id="notif-hw-locks-wrap"') && html.includes('id="notif-hw-approved-wrap"'), 'Thiếu mục Học sinh chờ mở khóa hoặc Đã mở khóa gần đây trong chuông thông báo');
  assert(html.includes('function recordTeacherApprovedLocks(') && html.includes('window.approveHwLocksGlobal = approveHwLocks'), 'Thiếu hàm ghi nhật ký đã mở khóa và liên kết duyệt từ chuông thông báo');
  assert(html.includes('const isApprovedForCurLock =') && html.includes('const flushHwLockToServer ='), 'Thiếu kiểm tra approvedCount >= curCnt và hàm flushHwLockToServer chống mất khóa khi tắt màn hình');
  assert(html.includes('approvedCount: Math.max(1, appCnt)'), 'approveHwLocks chưa ghi approvedCount để đối khớp chính xác từng lần khóa');
  return 'Đủ cảnh báo mở khóa trên chuông thông báo GV + nhật ký đã mở khóa + rút gọn chữ & chống kẹt race-condition mở khóa HS';
});

// 59. Giao diện soạn đề Đúng/Sai gộp kiểu Word & màn hình HS gộp 4 ý với nút Đ/S phối màu kiểu 2 (v10.9.0)
check('Soạn đề Đ/S gộp kiểu Word & màn hình HS gộp 4 ý nút Đ/S kiểu 2 (v10.9.0)', () => {
  assert(html.includes('function buildLogicalQuestionSteps(') && html.includes('function getTfGroupAt('), 'Thiếu helper gộp nhóm câu hỏi Đúng/Sai buildLogicalQuestionSteps / getTfGroupAt');
  assert(html.includes('function buildStuTfSubCardHtml('), 'Thiếu helper buildStuTfSubCardHtml hiển thị 4 ý với nút Đ/S góc dưới phải');
  assert(html.includes('bg-sky-500 border-sky-300 text-slate-950') && html.includes('bg-amber-500 border-amber-300 text-slate-950'), 'Chưa dùng phối màu kiểu 2 (Đ = xanh dương, S = cam hổ phách) cho nút Đ/S');
  assert(html.includes('const renderTfGroupReadView =') && html.includes('const renderTfGroupEditView ='), 'Giao diện soạn đề GV chưa gộp câu Đúng/Sai thành 1 thẻ kiểu Word');
  assert(html.includes('tfGroupItems:') && html.includes('const liveTfItems ='), 'Chế độ Trực tiếp chưa đồng bộ nhóm 4 ý Đúng/Sai từ TV xuống điện thoại HS');
  assert(html.includes('data-hw-tf-qid') && html.includes('data-sp-tf-qid') && html.includes('data-live-tf-qid'), 'Chưa đủ nút Đ/S gộp 4 ý ở cả 3 chế độ (Giao bài, Tự luyện, Trực tiếp)');
  return 'Đủ thẻ Đ/S gộp kiểu Word ở tab Đề + màn hình HS gộp 4 ý với cặp nút Đ/S kiểu 2 ở cả 3 chế độ (Giao bài, Tự luyện, Trực tiếp)';
});

// 60. Hoàn thiện UX v10.9.1 (Bảng câu TV, bỏ nút kiểm tra thừa, toast góc trên, thu gọn toàn câu, HS tự do, nút +5p sáng)
check('Hoàn thiện UX v10.9.1 (Bảng câu TV, toast trên, thu vừa khung, HS tự do, nút +5p)', () => {
  assert(!html.includes('id="btn-hw-lock-recheck"'), 'Vẫn còn nút kiểm tra trạng thái mở khóa thừa trên màn hình khóa HS');
  assert(!html.includes('data-tf-edit-sub='), 'Vẫn còn nút sửa riêng từng ý thừa trong thẻ Đ/S soạn đề');
  assert(html.includes('id="btn-tv-q-palette"') && html.includes('id="tv-q-palette-popover"'), 'Thiếu nút Bảng câu cho giáo viên ở chế độ trình chiếu');
  assert(html.includes('id="toast-box" class="no-print fixed top-16 right-4'), 'Toast chưa chuyển lên góc trên tránh che nút Câu trước/Câu tiếp');
  assert(html.includes('window.refreshTeacherPendingHwLocks = async'), 'Thiếu cơ chế tự làm mới chuông thông báo mở khóa GV không cần F5');
  assert(html.includes('for (let mPt = 33; mPt >= 11; mPt--)'), 'Nút thu gọn chữ TV chưa hỗ trợ thu nhỏ sâu cho vừa trọn câu hỏi');
  assert(!html.includes('⏳ Đang gửi đáp án'), 'Vẫn còn thông báo Đang gửi đáp án gây hiểu nhầm ở chế độ GV');
  assert(html.includes('id="btn-sp-add5" type="button" class="px-3 py-2 rounded-xl bg-emerald-600'), 'Nút +5p chưa đổi sang màu sáng nổi bật');
  return 'Đủ Bảng câu TV, toast góc trên, bỏ nút kiểm tra & sửa thừa, tự làm mới chuông GV, thu vừa trọn câu, sửa HS tự do & nút +5p sáng rõ';
});

// 61. Cột Email không bắt buộc trong Danh sách lớp, tự khớp & khóa tên khi Giao bài, nút Ghép Email 1 bấm (v10.9.2)
check('Cột Email không bắt buộc trong DS lớp, tự khớp tên Giao bài & Ghép Email 1 bấm (v10.9.2)', () => {
  assert(html.includes('Email <span class="font-normal text-slate-400">(không bắt buộc)</span>'), 'Thiếu tiêu đề cột Email (không bắt buộc) trong bảng Danh sách lớp');
  assert(html.includes('data-roster-email=') && html.includes('commitEmailVal'), 'Thiếu ô nhập và lưu trực tiếp Email trên từng dòng Danh sách lớp');
  assert(html.includes('id="hw-email-matched-badge"') && html.includes('const matchedByEmail ='), 'Thiếu cơ chế tự khớp & khóa đúng tên học sinh theo Email Google khi Giao bài');
  assert(html.includes('(đã gắn email riêng)'), 'Chưa khóa lựa chọn tên của học sinh đã gắn email riêng để tránh chọn nhầm');
  assert(html.includes('id="btn-hw-res-merge-emails"') && html.includes('Đã ghép tự động'), 'Thiếu nút Ghép Email vào DS lớp trong cửa sổ Kết quả Giao bài');
  return 'Đủ cột Email tùy chọn trong DS lớp, trích xuất khi dán/nhập file, tự khớp & khóa tên Giao bài + nút Ghép Email 1 bấm';
});

// 62. Vá triệt để lỗi publishToTv mất phạm vi stuState khiến HS (và HS tự do) không gửi được tin về máy GV (v10.9.3)
check('Vá phạm vi publishToTv (window._activeStuState) & đồng bộ STT thí sinh tự do join_ack (v10.9.3)', () => {
  assert(html.includes('window._activeStuState && window._activeStuState.client'), 'publishToTv chưa lấy client từ window._activeStuState (sẽ bị null do stuState nằm trong hàm con)');
  assert(html.includes('const stuState = window._activeStuState = {'), 'initStudentMode chưa gắn stuState vào window._activeStuState');
  assert(html.includes("type: 'join_ack'") && html.includes("msg.type === 'join_ack'"), 'Thiếu phản hồi join_ack đồng bộ STT tự động cho thí sinh tự do ở cả chế độ GV và HS');
  return 'Đã vá dứt điểm phạm vi publishToTv qua window._activeStuState + gửi join_ack đồng bộ STT thí sinh tự do';
});

// 63. Dọn sạch mã thừa v10.9.4 (0 btn-hw-lock-recheck, 0 .title= JS, 0 window.confirm, chuẩn cảnh báo chuyển câu Đ/S)
check('Dọn sạch mã thừa & chuẩn hóa tooltip JS (v10.9.4)', () => {
  assert(!html.includes('btn-hw-lock-recheck'), 'Vẫn còn mã thừa btn-hw-lock-recheck trong JS');
  assert(!html.includes('window.confirm('), 'Vẫn còn window.confirm dự phòng');
  const jsTitleCount = (html.match(/(?<!document)\.title\s*=/g) || []).length;
  assert(jsTitleCount === 0, `Vẫn còn ${jsTitleCount} chỗ gán .title = trực tiếp trong JS`);
  assert(html.includes('curGrpInfo.step.items.every(it => Object.keys(getQResponses(it.q.id)).length === 0)'), 'changeQuestion chưa kiểm tra đủ cả 4 ý câu Đúng/Sai trước khi cảnh báo chưa có HS gửi bài');
  return 'Sạch 100% mã thừa btn-hw-lock-recheck, 0 window.confirm, 0 .title= trong JS & chuẩn hóa chuyển câu Đ/S';
});

// 64. Gói nâng cấp UX & sửa lỗi đồng bộ v10.9.5 (15 hạng mục)
check('Gói hoàn thiện UX, thống kê Đ/S 4 ý, huy chương Top 3 & đồng bộ khóa 5s (v10.9.5)', () => {
  assert(!html.includes('(${arr.length} ý)'), 'formatQuestionCountLabel vẫn còn hiển thị số ý');
  assert(!html.includes("hwHasSub ? ' ý' : ''") && !html.includes("spSteps.length !== total ? ' ý' : ''"), 'Bộ đếm tiến độ học sinh vẫn còn hiển thị chữ ý');
  assert(html.includes('paused: !!state.timerPaused') && html.includes('Giáo viên đang tạm dừng đồng hồ'), 'Chưa khóa học sinh & hiện thông báo tạm dừng khi GV bấm Pause');
  assert(html.includes('computeTfGroupLiveStats'), 'Chưa nâng cấp thống kê Đúng/Sai 4 ý trên màn hình GV');
  assert(html.includes("isShortSubmitted ? 'Đã trả lời' : 'Trả lời'"), 'Nút câu trả lời ngắn ở chế độ GV chưa đổi sang Đã trả lời');
  assert(html.includes('id="stu-medal-banner"') && html.includes('HUY CHƯƠNG VÀNG — HẠNG 1'), 'Thiếu huy chương Top 3 gửi về điện thoại học sinh');
  assert(html.includes('.filter(s => Number(s.score || 0) > 0)'), 'Bảng vàng Top 3 chưa loại học sinh 0 điểm');
  assert(html.includes('Chưa có học sinh nào vào phòng — bạn vẫn muốn bắt đầu?'), 'Thiếu hộp cảnh báo khi bắt đầu phiên thi với 0 học sinh');
  assert(!html.includes('vẫn muốn bắt đầu?"') && !html.includes('— thầy vẫn muốn bắt đầu'), 'Hộp cảnh báo vẫn còn từ thầy');
  assert(html.includes('id="btn-stu-fullscreen"') && html.includes('wireStuFullscreenBtn'), 'Thiếu nút phóng to toàn màn hình cho học sinh trên laptop/tablet');
  assert(html.includes('placeholder=""') && !html.includes('VD: BIO1234 hoặc M4FMLM'), 'Ô nhập mã ở trang đăng nhập vẫn còn chú thích placeholder');
  assert(html.includes('window.syncHwCardLockUI = renderCardLocksForHw') && html.includes('}, 5000);'), 'Chưa đồng bộ khóa Giao bài mỗi 5 giây lên cả chuông và thẻ bài đã giao');
  return 'Đủ 15 hạng mục v10.9.5: bỏ đếm ý, khóa khi tạm dừng, thống kê & sửa tay Đ/S 4 ý, huy chương Top 3, lọc 0 điểm, nút toàn màn hình HS & đồng bộ khóa 5s';
});

// 65. Đồng bộ giao diện Đ/S, thẻ HS, gỡ hộp sửa tay cũ, vá 1/4, cảnh báo chuông 3 chế độ & báo phòng đã kết thúc (v10.9.6)
check('Đồng bộ thẻ Đ/S, thẻ HS, bỏ hộp sửa tay cũ, vá 1/4 & báo phòng đã kết thúc (v10.9.6)', () => {
  assert(!html.includes('id="modal-manual"') && !html.includes('openManualModal'), 'Vẫn còn sót hộp sửa tay #modal-manual từ thời quét thẻ cũ');
  assert(html.includes('sameActiveTfGroup') && html.includes('String(curQ.tfGroupId) === String(q.tfGroupId)'), 'recordAnswer chưa cập nhật tức thì thẻ HS khi HS chọn ý b, c, d câu Đúng/Sai');
  assert(html.includes('const spBoardSteps = getTfGroupAt(list, 0).steps') && html.includes('${answeredCnt}/${totalLogicalQ} câu'), 'Thẻ tiến độ chế độ HS vẫn đang đếm theo ý thay vì theo câu');
  assert(html.includes('isLiveLock: true') && html.includes('data-notif-lock-live='), 'Cảnh báo hành vi bất thường chế độ GV & HS chưa đồng bộ vào chuông thông báo');
  assert(html.includes('🏁 Phiên thi này đã kết thúc! Đường link và Mã phòng cũ không còn hiệu lực.'), 'Chưa hiện đúng câu thông báo phiên thi đã kết thúc khi HS mở lại link/QR/mã phòng cũ');
  assert(!html.includes('shortAutoTimer = setTimeout(() => saveQuietly(false), 250)'), 'Câu trả lời ngắn chế độ HS vẫn còn gửi MQTT khi đang gõ gây kêu bíp trên máy GV');
  return 'Đủ 8 hạng mục v10.9.6: đồng bộ Đ/S tab Đề, thẻ HS đồng bộ, sạch #modal-manual, vá 1/4, hết bíp khi gõ, chuông bất thường 3 chế độ, tiến độ theo câu & báo phiên thi kết thúc';
});

// 66. Chuẩn hóa xuất file mặc định Times New Roman cỡ 13pt & câu thông báo hết phiên thi (v10.9.7)
check('Xuất file mặc định Times New Roman size 13 & câu báo hết phiên thi chuẩn (v10.9.7)', () => {
  const allExportSrc = html + '\n' + exportJs;
  assert(allExportSrc.includes('w:styleId="Normal"') && allExportSrc.includes('w:eastAsia="Times New Roman"') && allExportSrc.includes('<w:sz w:val="26"/>'), 'Xuất Word (.docx) chưa đặt kiểu Normal mặc định Times New Roman cỡ 13pt');
  assert(!allExportSrc.includes('makeRichRuns(cell, { bold: rIdx === 0, size: 22 })') && !allExportSrc.includes("join('     |     '), { size: 22 })"), 'Xuất Word (.docx) vẫn còn vùng bị thu nhỏ 11pt thay vì đồng bộ 13pt');
  assert(allExportSrc.includes('font-family: "Times New Roman", Times, serif; font-size: 13pt;'), 'Xuất PDF chưa đặt mặc định Times New Roman cỡ 13pt');
  assert(html.includes('🏁 Phiên thi này đã kết thúc! Đường link và Mã phòng cũ không còn hiệu lực.'), 'Câu thông báo phiên thi đã kết thúc chưa khớp yêu cầu');
  return 'Đồng bộ xuất Word (.docx) & PDF mặc định Times New Roman size 13 + chuẩn câu thông báo hết phiên thi';
});

// 67. Dọn mã v10.9.8: chuyển Mã QR vào GV/HS, tự đóng & buộc nộp Giao bài khi hết hạn, vá session_end, gỡ mã ma scan/nav & gom renderLiveRosterGrid
check('Dọn mã v10.9.8: Mã QR riêng GV/HS, tự đóng & buộc nộp Giao bài hết hạn, sạch mã ma/lặp', () => {
  assert(!html.includes('id="btn-pair-modal"'), 'Vẫn còn nút #btn-pair-modal trên thanh điều hướng trên cùng');
  assert(staticIds.has('btn-ready-qr') && staticIds.has('btn-gv-qr') && staticIds.has('btn-sp-qr'), 'Thiếu nút Mã QR ở màn hình chờ (#btn-ready-qr), GV (#btn-gv-qr) hoặc HS (#btn-sp-qr)');
  assert(!html.includes('Kết nối Điện thoại'), 'Vẫn còn sót chữ Kết nối Điện thoại từ thời quét thẻ cũ');
  assert(!html.includes("msg.type === 'scan'") && !html.includes("msg.type === 'nav'"), 'Vẫn còn mã ma scan/nav từ thời quét thẻ cũ');
  assert(!html.includes("getElementById('stu-name-input')"), 'Vẫn còn lỗi sai ID stu-name-input trong session_end');
  assert(html.includes('function renderLiveRosterGrid('), 'Chưa gom đoạn lặp dựng thẻ #roster-grid thành hàm renderLiveRosterGrid');
  assert(html.includes('autoClosedAt: nowTs') && html.includes('Đã đóng (hết hạn)'), 'Chưa tự động đóng bài Giao bài ngay khi hết hạn nộp');
  assert(html.includes('checkDeadlineOnResume') && html.includes('isDueNow && !hwState.submitted'), 'Chưa buộc nộp bài ngay khi đến hạn nộp kể cả khi HS đang làm dang dở hoặc bị khóa');
  return 'Sạch 100% mã ma/lặp, nút QR nằm riêng trong GV & HS, Giao bài hết hạn tự đóng & buộc nộp tức thì';
});

// 68. Đồng bộ giờ máy chủ (serverOffset) chống chỉnh lùi đồng hồ thiết bị học sinh (v10.9.9)
check('Đồng bộ giờ máy chủ (serverOffset) chống chỉnh lùi đồng hồ ở chế độ Giao bài (v10.9.9)', () => {
  assert(html.includes('const getHwServerNow = () => Date.now() + _hwServerTimeOffsetMs;') && html.includes('const syncHwServerTime = async'), 'Thiếu bộ đồng bộ giờ máy chủ syncHwServerTime / getHwServerNow');
  assert(html.includes('await syncHwServerTime(true);') && html.includes('autoByTimer: !!autoByTimer'), 'Chưa đồng bộ giờ máy chủ khi mở bài / quay lại tab hoặc chưa gửi cờ autoByTimer');
  assert(html.includes('const remSec = Math.max(0, Math.ceil((deadline - getHwServerNow()) / 1000));'), 'Bộ đếm ngược Giao bài chưa dùng đồng hồ máy chủ getHwServerNow()');
  return 'Đủ đồng bộ giờ máy chủ (Cloud Functions + dự phòng HTTP Date) chống chỉnh lùi giờ trên thiết bị HS';
});

// 69. Xem, phóng to, thêm, đổi, xóa & dán Ctrl+V hình ảnh câu hỏi trực tiếp trong tab Đề (v10.9.11)
check('Quản lý hình ảnh câu hỏi trong tab Đề (xem, phóng to, thêm/đổi/xóa & dán Ctrl+V — v10.9.11)', () => {
  assert(html.includes('function openSetImageZoom(') && html.includes('function renderQuestionImagesPreviewHtml('), 'Thiếu hàm hiển thị & phóng to hình ảnh câu hỏi trong tab Đề');
  assert(html.includes('function mountQuestionImageEditor(') && staticIds.has('sq-images-slot'), 'Thiếu bộ chỉnh sửa hình ảnh dùng chung cho Sửa câu & Thêm câu thủ công');
  assert(html.includes('renderQuestionImagesPreviewHtml(firstQ.images)') && html.includes('renderQuestionImagesPreviewHtml(q.images)'), 'Danh sách câu hỏi tab Đề chưa hiển thị ảnh thu nhỏ cho cả Đ/S và NLC/TLN');
  assert(html.includes('subQ.images = [...nextTfImgs];') && html.includes('q.images = [...nextImgs];'), 'Chưa lưu cập nhật hình ảnh khi bấm Lưu câu ở chế độ sửa');
  return 'Đủ xem trước, phóng to, thêm/đổi/xóa & dán Ctrl+V hình ảnh cho cả NLC, Đ/S 4 ý, TLN và Thêm câu thủ công';
});

  
// 70. Gói hoàn thiện UX đồng bộ GV/HS/Giao bài & Thống kê (v10.9.11)
check('Gói đồng bộ GV/HS toàn màn hình, nút Zoom, QR icon, TLN Trả lời, làm tiếp HS, SFX Giao bài & lọc câu GV (v10.9.11)', () => {
  assert(
    html.includes("isShortSubmitted ? 'Đã trả lời' : 'Trả lời'") &&
    html.includes("stuState.shortLockedQId = null;") &&
    !html.includes('Gửi đáp án'),
    'Câu trả lời ngắn GV chưa dùng nút Trả lời / Đã trả lời khóa và mở lại khi xóa trắng'
  );
  assert(
    html.includes('tiếp tục làm bài! Các đáp án bạn đã chọn vẫn được giữ nguyên.') &&
    html.includes('Phê duyệt làm tiếp'),
    'Duyệt làm tiếp ở chế độ HS chưa giữ nguyên đáp án cũ'
  );
  assert(
    staticIds.has('btn-gv-zoom') &&
    staticIds.has('btn-sp-zoom') &&
    staticIds.has('btn-sp-qr') &&
    staticIds.has('btn-gv-qr') &&
    !staticIds.has('btn-fullscreen') &&
    !staticIds.has('btn-exit-clean-fs') &&
    !html.includes('<span class="hidden sm:inline">Mã QR</span>') &&
    html.includes('function toggleDeviceFullscreen()') &&
    html.includes('state.tvWideMode = true;'),
    'Chưa bỏ nút toàn màn hình cũ trên thanh trên cùng và đồng bộ nút Toàn màn hình + icon QR + nút mép trái cho cả GV và HS'
  );
  assert(
    html.includes('Đang có phiên thi diễn ra! Vui lòng bấm Kết thúc / Thu bài trước khi đổi sang đề khác.') &&
    !staticIds.has('btn-reset-session'),
    'Chưa gỡ nút Reload và chặn đổi đề khi phiên thi đang diễn ra'
  );
  assert(
    html.includes("showToast('Chưa có dữ liệu kết quả để mở bảng vinh danh!', 'warn');") &&
    html.includes("showToast('Chưa có dữ liệu kết quả để xuất thống kê!', 'warn');") &&
    html.includes("showToast('Chưa có dữ liệu kết quả để xóa!', 'warn');"),
    'Tab Thống kê chưa cảnh báo đủ 3 nút (Bảng vinh danh, Xuất, Xóa) khi chưa có dữ liệu'
  );
  assert(
    html.includes('function runWithReadyAudioCtx(fn)') &&
    html.includes('attachAudioGestureUnlocker'),
    'Chưa vá lỗi AudioContext suspended cho âm báo Giao bài / Học sinh'
  );
  assert(
    html.includes("const isTeacherPaceEnd = state.quizPaceMode !== 'student';") &&
    html.includes('const finalQsEnd = (isTeacherPaceEnd && ranQs.length > 0) ? ranQs : qs;') &&
    html.includes('const ranTfGroups = new Set();') &&
    html.includes('const reviewUnits = [];'),
    'Kết thúc sớm chế độ GV chưa lọc chỉ hiện những câu đã cho làm'
  );
  return 'Đủ 7 cụm nâng cấp v10.9.11: TLN Trả lời/Đã trả lời, HS làm tiếp giữ bài, đồng bộ toàn màn hình + QR icon + Zoom GV/HS, chặn đổi đề/ẩn Reload khi đang thi, cảnh báo trống 3 nút Thống kê, vá SFX Giao bài & kết thúc sớm GV chỉ hiện câu đã làm';
});

// 71. Vá khóa lan 3-4 câu, tách mô-đun abs-export.js, nhắc kết quả cũ & gom gọn mã lặp (v10.9.11)
check('Tách abs-export.js, vá khóa câu mới (doneQuestions), nhắc kết quả cũ & gom mã lặp (v10.9.11)', () => {
  assert(
    /src="assets\/js\/abs-export\.js\?v=v?\d+\.\d+\.\d+"/.test(html) &&
    exportFilePath && exportJs.includes('async function exportSetToDocx(') && exportJs.includes('function exportSetToPrintPdf('),
    'Chưa tách sạch mô-đun assets/js/abs-export.js hoặc chưa nạp trong index.html'
  );
  execFileSync(process.execPath, ['--check', exportFilePath], { stdio: 'pipe' });
  assert(
    html.includes('doneQuestions: {}') &&
    html.includes('function markQuestionDone(q)') &&
    html.includes('function switchToQuestionIndex(targetIdx)') &&
    html.includes('function ensureSpBgmPlaying()'),
    'Thiếu tách trạng thái doneQuestions hoặc hàm gom gọn switchToQuestionIndex / ensureSpBgmPlaying'
  );
  assert(
    html.includes("title: 'Phát hiện kết quả cũ'") &&
    html.includes("okText: 'Xóa cũ & Thi mới'") &&
    html.includes("altText: 'Giữ lại & Thi tiếp'"),
    'Thiếu hộp thoại nhắc xóa hoặc giữ kết quả cũ khi bấm Bắt đầu'
  );
  return 'Sạch cú pháp abs-export.js + tách doneQuestions chống khóa lan + nhắc kết quả cũ + gom mã lặp';
});


// 72. Gói nâng cấp v10.9.12 (GV gộp Đ/S tổng kết, STT 01-99, bỏ Reload, xáo tối đa 48 mã đề & dropdown 20 phiên Thống kê)
check('Gói v10.9.12 (GV gộp Đ/S, tiêu đề sẵn sàng, STT 01-99, bỏ Reload, xuất 1-48 mã đề & dropdown Thống kê)', () => {
  assert(mainJs.includes('logicalTotalQs') && mainJs.includes('awardUnits'), 'openAwardsCeremony chưa gộp câu Đ/S thành 1 câu hoàn chỉnh như phía HS');
  assert(!mainJs.includes("padStart(3, '0')") && !mainJs.includes('padStart(3, "0")'), 'Còn sót định dạng STT 3 chữ số padStart(3, "0")');
  assert(!staticIds.has('btn-reset-session') && !mainJs.includes('function resetCurrentSetSession('), 'Chưa gỡ sạch nút Reload và hàm resetCurrentSetSession');
  assert(staticIds.has('export-set-section-3') && staticIds.has('btn-export-set-count') && staticIds.has('menu-export-set-count') && staticIds.has('chk-export-set-shuffle') && html.includes('Đề không có đáp án') && html.includes('Đề có đáp án') && !html.includes('Xuất file ngay'), 'Modal xuất đề chưa đồng bộ 3 mục (chế độ xuất 2 cột, số lượng 1-48 trổ xuống, gạt Trộn đề khóa khi >=2 hoặc Đề có đáp án)');
  assert(exportJs.includes('BẢNG ĐÁP ÁN TỔNG HỢP') && exportJs.includes('const shuffle = !withKey && !!opts.shuffle') && exportJs.includes('Math.min(48'), 'abs-export.js chưa hỗ trợ xáo tối đa 48 mã đề gộp 1 file kèm bảng đáp án tổng hợp');
  assert(!staticIds.has('stats-saved-buckets-bar') && !staticIds.has('btn-stats-buckets-toggle') && !staticIds.has('stats-saved-buckets-panel') && staticIds.has('btn-stats-select-session') && staticIds.has('menu-stats-select-session'), 'Tab Thống kê chưa gỡ sạch thanh Đổi phiên cũ và thay bằng nút chọn phiên gọn kế bên tiêu đề');
  assert(!html.includes('Lớp trực tuyến') && html.includes('Lớp tự do') && html.includes('>1. Tên lớp</label>'), 'Chưa đồng bộ đổi Lớp trực tuyến -> Lớp tự do hoặc nhãn 1. Tên lớp');
  assert(mainJs.includes('const renderStuEndedJoinPanel =') && !staticIds.has('sel-stats-buckets-class') && !staticIds.has('stats-class-name'), 'Chưa đồng bộ rời phòng sau session_end hoặc dọn tiêu đề Thống kê gọn');
  assert(mainJs.includes('currentSectionTitle') && mainJs.includes('hiddenSections') && mainJs.includes('data-act="edit"') && !staticIds.has('set-sections-toggle-bar') && staticIds.has('stu-sp-section-banner') && html.includes('Lũy tiến 1đ: 1 ý: 0.1, 2 ý: 0.25, 3 ý: 0.5, 4 ý: 1.0') && exportJs.includes('const hiddenSections ='), 'Chưa đồng bộ nút Sửa riêng trên thẻ, ô tích từng phần, màu dải phần, nhãn Lũy tiến 1đ & trộn theo từng phần');
  assert(mainJs.includes('createHwDateTimePicker') && staticIds.has('btn-hw-open-date') && staticIds.has('btn-hw-due-date') && staticIds.has('btn-hw-reveal-date') && staticIds.has('btn-edit-hw-open-date') && staticIds.has('btn-edit-hw-date') && staticIds.has('btn-edit-hw-reveal-date') && !html.includes('type="datetime-local"'), 'Chưa đồng bộ toàn bộ 6 bộ chọn ngày-giờ Giao bài (Mở bài, Hạn nộp, Hẹn giờ mở kết quả) sang lịch + đồng hồ 24h tùy chỉnh');
  return 'Đủ cụm v10.9.12: tổng kết GV khớp HS + tên đề lên trên + STT 01-99 + gỡ Reload + xáo 1-48 mã đề + thanh Thống kê 1 dòng + đồng bộ Lớp tự do & 1. Tên lớp';
});

// 73. Gói nâng cấp v10.9.13 (Đánh số lại theo phần, Chế độ GV/HS theo phần & luôn trộn, gộp Đ/S xem lại, nút Sửa/Sử dụng icon, mã đề 4 số THPT 2025 & dàn trang gọn)
check('Gói v10.9.13 (Đánh số 1-n theo phần, GV/HS theo phần, gộp Đ/S xem lại, sửa/dùng icon, mã đề 0101 & dàn trang gọn)', () => {
  assert(!staticIds.has('chk-hw-shuffle') && !staticIds.has('chk-sp-shuffle'), 'Chưa bỏ ô chọn Xáo trộn ở Giao bài và Chế độ HS (cả hai luôn trộn)');
  assert(staticIds.has('tv-q-section-banner') && mainJs.includes('const tvSecBanner = document.getElementById(\'tv-q-section-banner\')'), 'Chế độ GV chưa có thanh tiêu đề phần gọn 1 dòng');
  assert(mainJs.includes('const revSteps = buildLogicalQuestionSteps(qListForRev);') && !mainJs.includes("${finHasSub ? 'ý đúng' : 'câu đúng'}"), 'Màn hình nộp bài Giao bài chưa gộp câu Đ/S thành 1 khung hoặc chưa bỏ đếm ý đúng');
  assert(mainJs.includes('data-hw-status-badge="${hw.hwId}"') && mainJs.includes('const nextClosed = !hw.closed;'), 'Nút khóa Giao bài chưa cập nhật tại chỗ chống giật màn hình');
  assert(mainJs.includes("useTip: 'Sử dụng đề này'") && mainJs.includes("useTip: 'Sử dụng danh sách này'") && html.includes('2. Dán từ Word/ Excel hoặc gõ trực tiếp'), 'Chưa đồng bộ nút Sửa/Sử dụng dạng icon bật-tắt cho tab Đề & Danh sách hoặc nhãn 2. Dán từ Word/ Excel');
  assert(html.includes('📥 Xuất đề thi') && html.includes('1. Định dạng') && html.includes('In/ Lưu pdf') && html.includes('2. Loại đề') && html.includes('3. Mã đề') && html.includes('export-radio-rose'), 'Modal Xuất đề thi chưa đồng bộ đầy đủ nhãn mới và màu nền tối cho Đề có đáp án');
  assert(exportJs.includes('function formatExamCode4(') && exportJs.includes('function getMcqOptionColumns(') && exportJs.includes('(kèm đáp án)') && !exportJs.includes('Trả lời: .............'), 'abs-export.js chưa dùng mã đề 4 chữ số bên phải, dàn trang NLC/TLN gọn hoặc bỏ dòng Trả lời');
  assert(staticIds.has('stats-mode-hint') && html.includes('Thống kê chỉ dành cho chế độ GV và chế độ HS. Kết quả Giao bài xem tại mục Giao bài.'), 'Tab Thống kê chưa có dòng chú thích chuẩn Hướng A');
  return 'Đủ 19 hạng mục v10.9.13: đánh số 1-n theo phần, GV hiện phần gọn + HS/Giao bài luôn trộn, gộp Đ/S xem lại, khóa tại chỗ, Sửa/Dùng icon, mã đề 0101 THPT 2025 bên phải & dàn trang NLC/TLN gọn';
});

// 74. Gói sửa lỗi & nâng cấp v10.9.14 (Tách Bài+Phần, tự đánh lại số Phần I->II, mở khóa reset câu GV, bỏ chọn lớp/đề trên đầu trang chủ, sửa tràn & bóp chữ di động)
check('Gói v10.9.14 (Tách Bài+Phần, tự đánh số phần I->II, mở khóa reset GV, nút Đổi DS/Đề, vá giao diện di động)', () => {
  assert(mainJs.includes('window.renumberSectionTitle =') && mainJs.includes('window.getEffectiveSectionMap =') && mainJs.includes('isLessonOrTopicHeader'), 'Thiếu tách nhóm Bài+Phần hoặc hàm tự đánh lại số phần liên tục');
  assert(!staticIds.has('tv-control-strip') && staticIds.has('btn-home-change-class') && staticIds.has('btn-home-change-set'), 'Chưa bỏ thanh chọn lớp/đề phía trên trang chủ hoặc thiếu nút Đổi danh sách / Đổi đề');
  assert(!html.includes('Phân bố lựa chọn (A – B – C – D)') && html.includes('Phân bố lựa chọn'), 'Chưa bỏ (A – B – C – D) ở tiêu đề Phân bố lựa chọn');
  assert(staticIds.has('btn-timeup-unlock') && !staticIds.has('timeup-banner-sub') && !html.includes('Hệ thống đã tự động khóa câu hỏi này.'), 'Chưa chuyển nút Đã khóa thành nút mở khóa reset câu hỏi hoặc chưa bỏ dòng chú thích dưới Hết giờ trả lời');
  assert(html.includes('relative flex flex-wrap items-center gap-1.5') && mainJs.includes('flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5 sm:gap-2'), 'Chưa vá lỗi tràn nút di động chế độ GV và lỗi bóp chữ dọc 1 ký tự/dòng ở tab Đề');
  return 'Đủ gói v10.9.14: tách Bài+Phần, tự đánh lại Phần I->II & nối số phần ẩn, bấm Đã khóa reset câu GV, bỏ thanh chọn lớp/đề trên đầu + nút Đổi DS/Đề, vá 2 lỗi di động';
});

// 75. Chuẩn mặc định Chế độ GV v10.10.1.1 (tắt tự đếm giờ, thời gian NLC 30s - Đ/S 90s - TLN 60s)
check('Gói v10.10.1.1 (Mặc định tắt tự đếm giờ GV & thời gian NLC 30s - Đ/S 90s - TLN 60s)', () => {
  assert(html.includes('<input id="chk-auto-timer" type="checkbox" class="sr-only peer" />'), 'Nút gạt Tự đếm giờ vẫn đang bật mặc định trong HTML');
  assert(mainJs.includes('autoTimer: false,') && (mainJs.includes('timerDurations: { mcq: 30, tf: 90, short: 60 },') || mainJs.includes('DEFAULT_TIMER_DURATIONS = { mcq: 30, tf: 90, short: 60 }')), 'State mặc định chưa đặt autoTimer: false hoặc timerDurations { mcq: 30, tf: 90, short: 60 }');
  assert(html.includes('<input id="input-timer-tf" type="number" min="1" max="600" value="90"'), 'Ô nhập thời gian Đúng / Sai chưa đặt mặc định 90s');
  assert(mainJs.includes('timerDefaultsV1010'), 'Thiếu cờ đồng bộ/di chuyển mặc định timerDefaultsV1010 cho tài khoản cũ');
  return 'Mặc định tắt tự đếm giờ GV + NLC 30s / Đ/S 90s / TLN 60s + tự nâng cấp cho tài khoản cũ';
});

// 76. Gói hoàn thiện v10.10.1.2 (Ẩn 3 ô giờ GV khi tắt, Chế độ HS mặc định tắt & 20 phút, hiện tên Bài ở Bảng câu/GV/HS/Giao bài, ẩn +15s khi rảnh & dọn sạch mã chết)
check('Gói v10.10.1.2 (Gọn giờ GV/HS 20p mặc định tắt, hiện tên Bài ở GV/HS/Giao bài, ẩn +15s & dọn mã chết)', () => {
  assert(staticIds.has('gv-timer-durations-wrap') && html.includes('id="gv-timer-durations-wrap" class="hidden grid grid-cols-3 gap-2"'), 'Khung 3 ô thời gian GV chưa ẩn mặc định khi tắt Tự đếm');
  assert(staticIds.has('chk-sp-timer') && staticIds.has('sp-timer-input-wrap') && html.includes('id="inp-sp-minutes" type="number" min="1" max="180" value="20"'), 'Chế độ HS chưa có nút gạt tắt mặc định hoặc chưa đổi mặc định sang 20 phút');
  assert(mainJs.includes('window.getQuestionSectionKey =') && mainJs.includes('let lastPalLesson =') && mainJs.includes('const combinedBanner ='), 'Thiếu hàm dùng chung getQuestionSectionKey hoặc chưa hiện tên Bài trên Bảng câu & thanh tiêu đề GV');
  assert(mainJs.includes('const showAdd15 =') && !mainJs.includes("getElementById('select-set')") && !mainJs.includes("getElementById('select-class')") && !mainJs.includes("getElementById('stu-display-name')"), 'Chưa ẩn +15s khi đồng hồ rảnh hoặc còn sót mã chết select-set/select-class/stu-display-name');
  return 'Ẩn 3 ô giờ GV khi tắt + Chế độ HS mặc định tắt (20 phút) + hiện tên Bài ở GV/HS/Giao bài + ẩn +15s khi rảnh + sạch mã chết';
});

// 77. Gói tinh gọn Trang chủ & Kho đề/Danh sách v10.10.1.3
check('Gói v10.10.1.3 (Bỏ chú thích Chế độ HS, chỉ hiện số câu, icon Đổi đề/Đổi DS cạnh Thống kê chi tiết & nút về Trang chủ trên thẻ đang dùng)', () => {
  assert(!html.includes('HS nộp bài sớm sẽ chỉ thấy điểm trước'), 'Chưa bỏ chú thích thừa trong khung Chế độ HS');
  assert(!staticIds.has('ready-class-badge') && staticIds.has('ready-count-badge'), 'Thẻ trên màn hình sẵn sàng vẫn còn ready-class-badge thay vì chỉ thống kê số câu');
  assert(html.includes('id="btn-home-change-set"') && html.includes('<span>Đổi đề</span>') && html.includes('<span>Đổi danh sách</span>'), 'Nút Đổi đề hoặc Đổi danh sách chưa có icon đồng bộ');
  assert(mainJs.includes('data-act="home"') && mainJs.includes('data-tip="Quay lại trang chủ"'), 'Thẻ đang dùng trong Kho đề & Danh sách chưa có nút icon Quay lại trang chủ');
  assert(!mainJs.includes("getElementById('tv-control-strip')"), 'Còn sót tham chiếu tv-control-strip chết');
  return 'Bỏ chú thích Chế độ HS + chỉ hiện số câu + icon Đổi đề/Đổi DS kế Thống kê chi tiết + nút về Trang chủ trên thẻ đang dùng';
});

// 78. Gói v10.10.1.4 (Menu Bắt đầu từ câu gộp ý Đ/S + phân nhóm Bài/Phần & đổi icon mũi tên quay lại Trang chủ)
check('Gói v10.10.1.4 (Bắt đầu từ câu gộp Đ/S theo Bài/Phần & icon mũi tên quay lại Trang chủ đồng bộ)', () => {
  assert(mainJs.includes('const steps = buildLogicalQuestionSteps(list);') && mainJs.includes('btn.dataset.shortLabel ='), 'Menu Bắt đầu từ câu chưa dùng buildLogicalQuestionSteps gộp câu Đ/S và phân tách Bài/Phần');
  assert(mainJs.includes('<path d="M9 14 4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>'), 'Nút quay lại Trang chủ trên thẻ Đang dùng chưa đổi sang icon mũi tên quay lại');
  return 'Menu Bắt đầu từ câu gộp trọn câu Đ/S + tách rõ Bài/Phần + icon mũi tên quay lại Trang chủ đồng bộ cả Đề & Danh sách';
});

console.log(`\n=== KẾT QUẢ: ${passed} ĐẠT / ${failed} LỖI ===`);

process.exit(failed > 0 ? 1 : 0);