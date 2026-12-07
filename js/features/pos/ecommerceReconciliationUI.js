import { reconcileEcommerceReturns, filterReconciliationRows, RECONCILIATION_LABELS, FOLLOWUP_LABELS } from './ecommerceReconciliationRules.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const date = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : 'Chưa có';
const shortDate = value => value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—';
const options = labels => Object.entries(labels).map(([value, label]) => `<option value="${value}">${esc(label)}</option>`).join('');
const PAGE_SIZE = 50;

export function parseShopeeOrderDate(orderCode = '') {
    const match = String(orderCode || '').trim().match(/^(\d{2})(\d{2})(\d{2})/);
    if (!match) return null;
    const year = 2000 + Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

function shippingBadgeClass(status = '') {
    const s = String(status || '').toLowerCase();
    if (s.includes('hủy') || s.includes('huỷ')) return 'recon-ship-cancelled';
    if (s.includes('không thành công')) return 'recon-ship-failed';
    if (s.includes('đã giao')) return 'recon-ship-delivered';
    return 'recon-ship-other';
}

// DOM-only module: injected service allows exercising real controls without touching production.
export function createReconciliationView(root, service, { onCreateReturn = null } = {}) {
    root.innerHTML = `
        <div class="recon-toolbar"><h3>Đơn hoàn sàn Shopee (từ Notion)</h3><div>
            <button type="button" data-recon="reload">Tải lại</button>
            <button type="button" data-recon="sync">Đồng bộ Notion</button></div></div>
        <p class="recon-hint">Dữ liệu hoàn sàn Shopee đổ trực tiếp từ Notion — bấm <strong>Nhận hoàn</strong> trên từng dòng để điền sẵn mã vận đơn và tạo phiếu hoàn kho ngay.</p>
        <p data-recon-sync role="status"></p><p data-recon-message role="status" aria-live="polite"></p>
        <div class="recon-counts" data-recon-counts></div>
        <div class="recon-filters">
            <label>Tìm mã vận đơn / mã đơn<input data-recon-search type="search" autocomplete="off"></label>
            <label>Shop<select data-recon-shop><option value="">Tất cả shop</option></select></label>
            <label>Kết quả<select data-recon-status><option value="attention">Cần xử lý</option><option value="">Tất cả</option>${options(RECONCILIATION_LABELS)}</select></label>
            <label>Theo dõi<select data-recon-followup><option value="">Tất cả</option>${options(FOLLOWUP_LABELS)}</select></label>
        </div>
        <div class="recon-table-scroll"><table><thead><tr><th>Mã vận đơn / Đơn sàn</th><th>Ngày đặt / Phát hiện</th><th>Chiều giao & Trạng thái sàn</th><th>Phiếu POS / Ghi chú</th><th>Kết quả</th><th>Theo dõi</th><th>Thao tác</th></tr></thead><tbody data-recon-rows></tbody></table></div>
        <div class="recon-toolbar"><span data-recon-page></span><div><button type="button" data-recon="prev">Trước</button><button type="button" data-recon="next">Sau</button></div></div>
        <dialog class="recon-detail" aria-labelledby="recon-detail-title">
            <div class="recon-toolbar"><h3 id="recon-detail-title">Chi tiết đối chiếu</h3><button type="button" data-recon="close" aria-label="Đóng chi tiết">Đóng</button></div>
            <div data-recon-detail></div><p data-recon-detail-message role="status" aria-live="polite"></p>
            <form data-recon-form><label>Theo dõi xử lý<select name="status">${options(FOLLOWUP_LABELS)}</select></label>
                <label>Ghi chú (bắt buộc)<textarea name="note" required maxlength="2000" rows="3"></textarea></label>
                <p class="recon-hint">“Đã giải quyết” chỉ là ghi chú xử lý, không xác nhận nhận hàng hay thay đổi tồn kho.</p>
                <button type="submit">Lưu theo dõi</button></form>
            <h4>Lịch sử xử lý</h4><ol data-recon-events></ol><button type="button" data-recon="history" hidden>Xem lịch sử cũ hơn</button>
        </dialog>`;
    const el = selector => root.querySelector(selector);
    const dialog = el('dialog');
    const form = el('form');
    let snapshot = null, rows = [], filtered = [], page = 1, busy = false;
    let selected = null, detailVersion = 0, pending = null, saving = false, detailReady = false, lastFocus = null, history = [];
    const message = text => { el('[data-recon-message]').textContent = text; };
    const detailMessage = text => { el('[data-recon-detail-message]').textContent = text; };

    function render() {
        filtered = filterReconciliationRows(rows, { search: el('[data-recon-search]').value, shop: el('[data-recon-shop]').value,
            status: el('[data-recon-status]').value, followup: el('[data-recon-followup]').value });
        const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
        page = Math.min(page, pages);
        el('[data-recon-counts]').innerHTML = Object.entries(RECONCILIATION_LABELS).map(([key, label]) =>
            `<button type="button" data-recon-filter="${key}" aria-pressed="${el('[data-recon-status]').value === key}"><strong>${rows.filter(r => r.status === key).length}</strong> ${esc(label)}</button>`).join('');
        el('[data-recon-rows]').innerHTML = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(row => {
            const orderDate = parseShopeeOrderDate(row.source?.order_code);
            const detectedText = row.source?.detected_at ? shortDate(row.source.detected_at) : (row.receipts[0]?.received_at ? shortDate(row.receipts[0].received_at) : '—');
            const shipStatus = row.source?.shipping_status || '';
            const shipPill = shipStatus ? `<span class="recon-ship ${shippingBadgeClass(shipStatus)}">${esc(shipStatus)}</span>` : '';
            const mktStatus = row.source?.marketplace_status && row.source.marketplace_status !== '-' ? `<div class="recon-sub">${esc(row.source.marketplace_status)}</div>` : '';
            const receiptSummary = row.receipts.map(r => `${esc(r.return_code)}${r.status === 'cancelled' ? ' (Đã hủy)' : ''}`).join('<br>') || 'Chưa có phiếu';
            const latestNote = row.followup?.note ? `<div class="recon-sub" title="${esc(row.followup.note)}">Ghi chú: ${esc(row.followup.note.slice(0, 60))}${row.followup.note.length > 60 ? '…' : ''}</div>` : '';
            const receiveBtn = typeof onCreateReturn === 'function' && row.status === 'missing_receipt' && row.tracking_code
                ? `<button type="button" class="recon-btn-receive" data-recon-receive="${esc(row.tracking_code)}" data-recon-order="${esc(row.source?.order_code || '')}">Nhận hoàn</button>`
                : '';

            return `<tr>
                <td><strong>${esc(row.tracking_code || 'Thiếu mã')}</strong><div class="recon-sub">${esc(row.source?.order_code || '—')}</div></td>
                <td>${orderDate ? `<div>Đặt: <strong>${esc(orderDate)}</strong></div>` : ''}<div class="recon-sub">${row.source ? 'Hoàn' : 'POS'}: ${esc(detectedText)}</div></td>
                <td>${shipPill}${mktStatus}<div class="recon-sub">${esc(row.source?.shop || '—')}</div></td>
                <td>${receiptSummary}${latestNote}</td>
                <td><span class="recon-badge recon-${row.status}">${esc(RECONCILIATION_LABELS[row.status])}</span></td>
                <td>${esc(FOLLOWUP_LABELS[row.followup?.status || 'open'])}</td>
                <td><div class="recon-actions">${receiveBtn}<button type="button" data-recon-case="${esc(row.case_key)}">Xem chi tiết</button></div></td>
            </tr>`;
        }).join('')
            || `<tr><td colspan="7">${snapshot ? 'Không có dòng phù hợp bộ lọc.' : 'Chưa tải được dữ liệu đối chiếu.'}</td></tr>`;
        el('[data-recon-page]').textContent = `${filtered.length} dòng · Trang ${page}/${pages}`;
        el('[data-recon="prev"]').disabled = page <= 1;
        el('[data-recon="next"]').disabled = page >= pages;
    }

    async function load() {
        const data = await service.load();
        if (!data || !Array.isArray(data.sources) || !Array.isArray(data.receipts) || !Array.isArray(data.events) || !data.sync) throw new Error('Dữ liệu đối chiếu không hợp lệ.');
        snapshot = data;
        rows = reconcileEcommerceReturns(data);
        const shop = el('[data-recon-shop]').value;
        const shops = [...new Set(rows.map(r => r.source?.shop).filter(Boolean))].sort();
        el('[data-recon-shop]').innerHTML = '<option value="">Tất cả shop</option>' + shops.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
        el('[data-recon-shop]').value = shops.includes(shop) ? shop : '';
        const sync = data.sync;
        const stale = sync.last_success_at && Date.now() - Date.parse(sync.last_success_at) > 26 * 3600000;
        el('[data-recon-sync]').textContent = `${sync.last_success_at ? 'Notion cập nhật: ' + date(sync.last_success_at) : 'Notion chưa đồng bộ thành công.'}${sync.running ? ' · Đang đồng bộ.' : ''}${sync.last_error ? ' · Lần đồng bộ gần nhất lỗi: ' + sync.last_error + '. Đang dùng bản cũ.' : ''}${stale ? ' · Dữ liệu đã cũ, cần đồng bộ lại.' : ''}`;
        render();
    }

    async function refresh(sync = false) {
        if (busy) return;
        busy = true;
        for (const action of ['reload', 'sync']) el(`[data-recon="${action}"]`).disabled = true;
        root.setAttribute('aria-busy', 'true');
        message(sync ? 'Đang đọc danh sách Notion…' : 'Đang tải dữ liệu…');
        try {
            const result = sync ? await service.sync() : null;
            await load();
            message(result?.busy ? 'Đã có lượt đồng bộ đang chạy hoặc vừa chạy. Bấm Tải lại POS sau khoảng một phút.' : sync ? 'Đã đồng bộ và đối chiếu. Không thay đổi tồn kho.' : 'Đã tải dữ liệu POS.');
        } catch (error) {
            message(`${error.message} ${snapshot ? 'Vẫn hiển thị bản tải trước.' : 'Chưa thể kết luận kết quả đối chiếu.'}`);
        } finally {
            busy = false;
            root.setAttribute('aria-busy', 'false');
            for (const action of ['reload', 'sync']) el(`[data-recon="${action}"]`).disabled = false;
        }
    }

    function renderHistory() {
        el('[data-recon-events]').innerHTML = history.map(e => `<li><strong>${esc(FOLLOWUP_LABELS[e.status])}</strong> · ${esc(e.actor_name)} · ${esc(date(e.created_at))}<p class="recon-note">${esc(e.note)}</p></li>`).join('') || '<li>Chưa có ghi chú xử lý.</li>';
    }

    function close() {
        if (saving) return;
        if ((pending || form.elements.note.value.trim()) && !window.confirm('Ghi chú chưa được xác nhận lưu. Đóng và bỏ nội dung đang nhập?')) return;
        detailVersion++; pending = null; selected = null;
        dialog.close(); lastFocus?.focus();
    }

    async function open(key, focus) {
        selected = rows.find(r => r.case_key === key);
        if (!selected) return;
        lastFocus = focus;
        pending = null; history = []; detailReady = false;
        const version = ++detailVersion, row = selected;
        form.reset();
        form.elements.status.value = row.followup?.status || 'open';
        form.querySelector('button').disabled = true;
        form.elements.note.disabled = false; form.elements.status.disabled = false;
        detailMessage('Đang tải chi tiết…');
        el('[data-recon="history"]').hidden = true;
        renderHistory();
        const s = row.source;
        el('[data-recon-detail]').innerHTML = `<p><strong>${esc(row.tracking_code || 'Thiếu mã')}</strong> · ${esc(RECONCILIATION_LABELS[row.status])}</p>
            <p>${esc(row.reason)}</p><h4>Thông tin sàn</h4>${s ? `<p>Đơn: ${esc(s.order_code)} · Shop: ${esc(s.shop)}</p><p>${esc(s.marketplace_status)}</p>
            <p>Chiều giao hàng: ${esc(s.shipping_status)} (không phải xác nhận shop nhận hoàn)</p>
            <p>Xử lý trên Notion: ${esc(s.source_followup || 'Chưa có')} · Phát hiện: ${esc(date(s.detected_at))}</p>
            <a href="https://www.notion.so/${esc(s.id.replaceAll('-', ''))}" target="_blank" rel="noopener noreferrer">Mở Notion</a>` : '<p>Chưa thấy trên danh sách Notion đã đọc.</p>'}
            <p><button type="button" data-recon="copy">Sao chép thông tin hỏi vận chuyển</button></p>
            <h4>Phiếu nhận thực tế</h4>${row.receipts.map(r => `<section><h5>${esc(r.return_code)} · ${r.status === 'completed' ? 'Còn hiệu lực' : 'Đã hủy'}</h5>
                <p>Nhận: ${esc(date(r.received_at))} · ${esc(r.created_by_name)}</p><p class="recon-note">${esc(r.note)}</p>
                ${r.status === 'cancelled' ? `<p>Hủy: ${esc(date(r.cancelled_at))} · ${esc(r.cancellation_reason)}</p>` : ''}
                <ul data-recon-items="${esc(r.id)}"></ul></section>`).join('') || '<p>Chưa có phiếu nhận.</p>'}`;
        dialog.showModal();
        try {
            const detail = await service.detail(key);
            if (version !== detailVersion) return;
            history = detail.events;
            // Current history is authoritative for concurrent-edit detection.
            selected = { ...row, followup: history[0] || null, expected_id: detail.latest_id || null };
            form.elements.status.value = selected.followup?.status || 'open';
            for (const list of root.querySelectorAll('[data-recon-items]')) {
                list.innerHTML = detail.items.filter(i => i.return_id === list.dataset.reconItems).map(i => `<li>${esc(i.product_name)} · ${esc(i.quantity)} ${esc(i.unit_name)} · Lô ${esc(i.batch_number || '—')}</li>`).join('') || '<li>Không có dòng hàng.</li>';
            }
            renderHistory();
            el('[data-recon="history"]').hidden = history.length < 50;
            detailReady = true;
            form.querySelector('button').disabled = false;
            detailMessage('');
        } catch (error) { if (version === detailVersion) detailMessage(error.message + ' Đóng và mở lại để thử.'); }
    }

    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (saving || !selected || !detailReady) return;
        if (!pending && !form.elements.note.value.trim()) { detailMessage('Vui lòng nhập ghi chú.'); return; }
        pending ||= { p_id: crypto.randomUUID(), p_case_key: selected.case_key, p_status: form.elements.status.value,
            p_note: form.elements.note.value.trim(), p_expected_id: selected.expected_id || null };
        saving = true;
        form.querySelector('button').disabled = true;
        form.elements.note.disabled = true; form.elements.status.disabled = true;
        detailMessage('Đang lưu…');
        try {
            await service.save(pending);
            pending = null; form.elements.note.value = '';
            saving = false; dialog.close(); lastFocus?.focus();
            message('Đã lưu theo dõi.');
            try { await load(); } catch { message('Đã lưu theo dõi nhưng chưa tải lại được danh sách. Bấm Tải lại POS.'); }
        } catch (error) {
            // Retry is immutable: unknown network outcomes must not append a duplicate event.
            detailMessage(error.message + ' Nếu mất mạng, bấm Lưu để thử lại đúng lượt này; không tạo lượt mới.');
        } finally { saving = false; form.querySelector('button').disabled = false; }
    });

    root.addEventListener('click', async event => {
        const button = event.target.closest('button');
        if (!button || button.disabled) return;
        if (button.dataset.reconReceive && typeof onCreateReturn === 'function') {
            onCreateReturn({
                trackingCode: button.dataset.reconReceive,
                orderCode: button.dataset.reconOrder || ''
            });
            return;
        }
        if (button.dataset.reconCase) { await open(button.dataset.reconCase, button); return; }
        if (button.dataset.reconFilter) { el('[data-recon-status]').value = button.dataset.reconFilter; page = 1; render(); return; }
        const action = button.dataset.recon;
        if (action === 'reload' || action === 'sync') await refresh(action === 'sync');
        if (action === 'prev' || action === 'next') { page += action === 'prev' ? -1 : 1; render(); }
        if (action === 'close') close();
        if (action === 'copy' && selected) {
            const text = `Nhờ kiểm tra tình trạng hoàn kiện Shopee: ${selected.tracking_code || '(chưa có mã)'}. Mã đơn: ${selected.source?.order_code || 'chưa có'}. Shop: ${selected.source?.shop || 'chưa có'}. POS: ${RECONCILIATION_LABELS[selected.status]}. Vui lòng xác nhận hành trình hoàn và thời gian giao về shop.`;
            try { await navigator.clipboard.writeText(text); detailMessage('Đã sao chép.'); }
            catch { detailMessage('Không truy cập được clipboard. Nội dung: ' + text); }
        }
        if (action === 'history' && selected) {
            const version = detailVersion;
            button.disabled = true;
            try {
                const detail = await service.detail(selected.case_key, history.at(-1)?.sequence);
                if (version !== detailVersion) return;
                history.push(...detail.events); renderHistory(); button.hidden = detail.events.length < 50;
            } catch (error) { if (version === detailVersion) detailMessage(error.message); }
            finally { button.disabled = false; }
        }
    });
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    window.addEventListener('beforeunload', event => {
        if (dialog.open && (pending || saving || form.elements.note.value.trim())) {
            event.preventDefault(); event.returnValue = '';
        }
    });
    for (const selector of ['[data-recon-search]', '[data-recon-shop]', '[data-recon-status]', '[data-recon-followup]']) {
        el(selector).addEventListener(selector.includes('search') ? 'input' : 'change', () => { page = 1; render(); });
    }
    render();
    return { refresh };
}
