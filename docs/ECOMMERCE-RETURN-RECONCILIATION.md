# Đối chiếu hoàn Shopee — bản local, chưa triển khai production

## Nghiệp vụ và UI

Vào Hóa đơn → Xuất TMĐT → Đối chiếu hoàn sàn. Notion là nguồn tham chiếu, không tạo chứng từ nhận hàng. Phiếu POS còn hiệu lực mới là ghi nhận thực nhận. So mã dùng cùng normalizer của phiếu hoàn hiện tại; chỉ Shopee, không so với Lazada/TikTok.

- Khớp một mã duy nhất + một phiếu completed: khớp mã, **không** kết luận đủ SKU/số lượng.
- Notion có nhưng không có phiếu completed: chưa ghi nhận nhận hàng. Phiếu cancelled được giữ trong chi tiết, không tính là nhận.
- POS có, Notion chưa có: chỉ kết luận sau ít nhất một lần đồng bộ thành công. Trước đó ghi cần kiểm tra.
- Thiếu/trùng mã (kể cả giữa các shop), nguồn bị bỏ/archived, yêu cầu hoàn bị hủy hoặc hoàn tiền không cần trả hàng: cần kiểm tra. Không tự suy ra mất hàng, quá hạn, nhận lại hàng từ trạng thái giao chiều đi hoặc màu Notion.
- Dòng Notion hoàn toàn trống được bỏ qua. Dòng có thông tin nhưng thiếu mã vẫn hiện để kiểm tra.
- Ghi chú open/contacted/waiting/resolved độc lập với kết quả so khớp. resolved không cộng tồn hay xác nhận nhận hàng. Nếu một phiếu POS-only sau này khớp Notion, lịch sử cũ của phiếu vẫn hiển thị.
- Tab có tìm kiếm, lọc shop/kết quả/xử lý, phân trang 50 dòng, drawer native dialog, chi tiết mặt hàng thực nhận, link Notion, sao chép nội dung hỏi vận chuyển. Không gửi tin tự động.

## DATABASE SCHEMA DESIGN

Database: PostgreSQL / Supabase. Domain: đối chiếu và ghi chú, không mở rộng kế toán/kho.

### ENTITY RELATIONSHIP DIAGRAM

```text
Notion (read only) → ecommerce_return_sources ← snapshot sync state
                       │ match by Shopee + normalized tracking (not FK)
                   ecommerce_returns → ecommerce_return_items (existing, read only)
                       │ logical case key notion:<id> / pos:<id>
employees ← actor_id — ecommerce_reconciliation_events (append only)
```

### TABLE DEFINITIONS / RELATIONSHIPS / INDEXES

Migration `106_ecommerce_return_reconciliation.sql` tạo 3 bảng riêng:

- `ecommerce_return_sources`: PK Notion page UUID, giữ metadata nguồn và `source_missing` để không mất dấu khi Notion xóa/ẩn dòng. Không UNIQUE tracking vì phải phát hiện trùng.
- `ecommerce_reconciliation_sync`: singleton, lease 2 phút, cooldown 1 phút, thời điểm đọc thành công và mã lỗi. Không trả lease ra frontend.
- `ecommerce_reconciliation_events`: append-only; unique request UUID để retry, identity sequence để thứ tự xác định, actor FK employees, trạng thái/ghi chú ràng buộc. Index `(case_key, sequence DESC)` cho tra lịch sử và khóa optimistic.

`case_key` là tham chiếu đa hình, được RPC kiểm tra tồn tại; không dùng FK giả tới hai bảng. Quyền chỉ qua RPC, RLS bật, revoke direct access kể cả service_role. RPC user kiểm tra employee active + access_invoices (role fallback giống UI cho manager/staff chưa tùy chỉnh quyền). Tên người ghi lấy từ DB/auth.uid, không nhận từ client.

### MIGRATION SCRIPTS / Cấu hình triển khai

**Chưa tự chạy migration, deploy, tạo token hoặc thay đổi máy N8NPC.**

1. Duyệt và thử migration 106 trên PostgreSQL/Supabase kiểm thử với các migration trước đã có. Không sửa migration cũ.
2. Tạo Notion integration **Read content only**, chỉ chia sẻ database `3f070655a9aa814f8ddace4aae761006`. Data source cố định `3f070655-a9aa-8136-9277-000b9458270e`, API version `2025-09-03`. Không lấy key kết nối MCP của agent làm key website.
3. Backend/Vercel environment: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (sẵn có nếu API quản lý nhân viên hoạt động), `NOTION_RETURN_TOKEN`, `CRON_SECRET` ngẫu nhiên mạnh. Không ghi token trong browser, git, ảnh hoặc log. Không cần quyền Notion ghi.
4. Sau khi được duyệt triển khai: chạy migration, deploy với project root `apps/pos`. `vercel.json` đăng ký GET `/api/ecommerce-return-sync` hằng ngày **02:00 UTC = 09:00 Việt Nam**; Vercel Cron gửi Bearer CRON_SECRET. Lịch daily tương thích mức tần suất Hobby; không bảo đảm chính xác từng phút của nhà cung cấp. Không đổi lịch Zalo. POST nút Đồng bộ Notion dùng JWT nhân viên. Nếu dùng hosting khác, cần scheduler gọi cùng GET bằng backend secret; lịch trong Vercel không tự chạy ở N8NPC.
5. Nghiệm thu một lần đồng bộ thật: số dòng có dữ liệu khớp nguồn, timestamp cập nhật; chọn một phiếu thực để so mã, kiểm tra user không quyền bị từ chối, không có thay đổi tồn/chứng từ. Không tạo phiếu thử trên production chỉ để test.

Rollback ứng dụng: gỡ lịch cron mới và triển khai lại bản UI/API trước. **Giữ nguyên 3 bảng** để bảo toàn ghi chú. Đây là rollback không mất dữ liệu, không ảnh hưởng phiếu hoàn cũ. Nếu cần tháo schema trên môi trường thử nghiệm đã xác nhận không có dữ liệu cần giữ:

```sql
BEGIN;
DROP FUNCTION public.add_ecommerce_reconciliation_event(uuid,text,text,text,uuid);
DROP FUNCTION public.get_ecommerce_reconciliation_detail(text,bigint);
DROP FUNCTION public.get_ecommerce_reconciliation();
DROP FUNCTION public.finish_ecommerce_reconciliation_sync(uuid,jsonb,text);
DROP FUNCTION public.begin_ecommerce_reconciliation_sync();
DROP FUNCTION public.can_access_ecommerce_reconciliation();
DROP TABLE public.ecommerce_reconciliation_events;
DROP TABLE public.ecommerce_return_sources;
DROP TABLE public.ecommerce_reconciliation_sync;
COMMIT;
```

### OPTIMIZATION NOTES / Tính toàn vẹn

- Đọc hết trang Notion trước, ghi atomically. Lỗi schema, 429, mất mạng, cursor lặp, vượt giới hạn không công bố kết quả thiếu. Lease chống hai lượt sync ghi đè nhau; lượt đã hết lease không được ghi.
- Timeout đọc 45 giây; giới hạn 5.000 dòng nguồn/lần đọc, 8 MiB payload. Không tự cắt bớt. Giãn ít nhất 350ms giữa các request; 429/5xx retry tối đa 2 lần theo Retry-After (tối đa 10 giây mỗi lần), vẫn trong timeout chung. Vercel function cấu hình maxDuration 60 giây; nếu hosting khác giới hạn thấp cần giảm quy mô hoặc chuyển riêng scheduler, không bỏ timeout/giới hạn.
- Đọc đối chiếu là một snapshot DB consistent, không dùng fetchEcommerceReturns cũ chỉ lấy 200 dòng. Giới hạn 10.000 dòng nguồn/phiếu mỗi loại rồi báo lỗi; nếu vượt thì chuyển sang đối chiếu/phân trang server-side. Chi tiết chỉ tải khi mở; lịch sử 50 dòng/trang.
- Mất mạng lưu ghi chú: giữ form, khóa nội dung pending, retry cùng UUID/body. DB trả lại kết quả cũ nếu đã ghi, không nhân đôi. Hai người ghi cùng case: expected latest UUID chống ghi đè; người sau phải tải lại.
- Ghi chú đang nhập **không có bản nháp bền qua F5**. Đóng drawer có xác nhận; không tự lưu offline hoặc tự gửi nền. Trước khi reload/tab close, trình duyệt cảnh báo nếu còn ghi chú/pending.
- Nếu sync thất bại: timestamp bản gần nhất vẫn giữ, UI báo đang dùng dữ liệu cũ. Dữ liệu quá 26 giờ có cảnh báo.

## Kiểm thử

```powershell
cd D:\Khaihoanpharmapos\monorepo\apps\pos
npm.cmd test -- --runInBand --cacheDirectory=../../artifacts/pos-hardening-jest-cache
node tests/e2e/ecommerceReconciliation.test.js
# Chỉ phục vụ kiểm thử DB trong bộ nhớ; không thêm dependency vào ứng dụng:
npm.cmd install --prefix ../../artifacts/reconciliation-db-check --no-save --no-package-lock --ignore-scripts @electric-sql/pglite@0.3.14
node tests/e2e/ecommerceReconciliationDatabase.test.js
```

Test browser dùng trang invoices và module thật, RPC/API fixture; chặn toàn bộ kết nối ứng dụng bên ngoài. Không phải bằng chứng đã triển khai/live DB. Ảnh nằm `monorepo/artifacts/ecommerce-reconciliation/` (gitignored).

### Kết quả local 17/10/2026

- Jest: 161 suites, 563 tests đạt, bao gồm hash bảo vệ module lõi.
- Chromium: giao diện invoices thật, navigation/lọc/phân trang/phiếu hủy, drawer desktop/mobile/dark, chống HTML injection, lỗi đọc/sync, mất phản hồi sau ghi và retry cùng ID đều đạt với backend fixture.
- PostgreSQL trong bộ nhớ (PGlite): migration chạy được; anon/inactive/no-permission bị từ chối; khóa/cooldown, lease sai, rollback toàn bộ khi batch sai, giữ nguồn bị xóa, ghi chú idempotent, xung đột expected ID, lịch sử POS→Notion và rollback schema đạt. Dùng schema lõi tối thiểu mô phỏng, **không thay thế kiểm tra migration trên schema Supabase đích**.
- Chưa cấu hình token Notion backend, chưa đồng bộ thật, chưa deploy/chạy migration production, chưa commit/push.
