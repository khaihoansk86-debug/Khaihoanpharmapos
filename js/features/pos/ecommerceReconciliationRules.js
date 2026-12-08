import { normalizeEcommerceTrackingCode } from './ecommerceReturnRules.js';

export const RECONCILIATION_LABELS = {
    matched: 'Đã có phiếu nhận POS',
    missing_receipt: 'Đang hoàn / Chờ nhận',
    missing_source: 'POS có — chưa thấy trên sàn',
    review: 'Cần kiểm tra'
};
export const FOLLOWUP_LABELS = {
    open: 'Chờ nhận', contacted: 'Đã liên hệ', waiting: 'Chờ phản hồi', resolved: 'Đã nhận hàng'
};

export const RETURN_CATEGORY_META = {
    customer_return: { key: 'customer_return', label: 'Đơn khách trả', hint: 'Khách đã nhận rồi gửi trả' },
    failed_delivery: { key: 'failed_delivery', label: 'Giao thất bại hoàn về', hint: 'Giao không thành công / hoàn kho' },
    cancelled: { key: 'cancelled', label: 'Đơn hủy', hint: 'Đơn đã hủy trên sàn' },
    other: { key: 'other', label: 'Hoàn khác', hint: 'Trạng thái khác' }
};

export function classifyEcommerceReturnCategory(row = {}) {
    const ship = String(row?.source?.shipping_status || '').toLocaleLowerCase('vi');
    const market = String(row?.source?.marketplace_status || '').toLocaleLowerCase('vi');

    if (ship.includes('không thành công') || ship.includes('thất bại')) {
        return RETURN_CATEGORY_META.failed_delivery;
    }
    if (ship.includes('hủy') || ship.includes('huỷ')) {
        return RETURN_CATEGORY_META.cancelled;
    }
    if (ship.includes('đã giao') || market.includes('người mua đang trả') || market.includes('trả hàng') || market.includes('chờ bạn xác nhận hàng trả')) {
        return RETURN_CATEGORY_META.customer_return;
    }
    return RETURN_CATEGORY_META.other;
}

export function isNotionFollowupReceived(sourceFollowup = '') {
    const label = String(sourceFollowup || '').trim().toLocaleLowerCase('vi');
    return label === 'đã nhận lại hàng' || label === 'đã nhận' || label === 'đã xử lý';
}

export function isEcommerceReturnReceived(row = {}) {
    return row?.status === 'matched'
        || row?.followup?.status === 'resolved'
        || isNotionFollowupReceived(row?.source?.source_followup)
        || (row?.source === null && (row?.receipts || []).some(r => r.status === 'completed'));
}

export function vietnamMonthKey(value = new Date()) {
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit'
    }).format(parsed).slice(0, 7);
}

export function getReconciliationRowMonthKey(row = {}) {
    const rawDate = row?.source?.detected_at
        || row?.source?.source_updated_at
        || row?.receipts?.[0]?.received_at
        || null;
    if (rawDate) {
        const key = vietnamMonthKey(rawDate);
        if (key) return key;
    }
    const orderMatch = String(row?.source?.order_code || '').trim().match(/^(\d{2})(\d{2})\d{2}/);
    if (orderMatch) {
        return `${2000 + Number(orderMatch[1])}-${orderMatch[2]}`;
    }
    return null;
}

export function isEcommerceReturnPending(row = {}) {
    return Boolean(row?.source)
        && row?.source?.source_missing !== true
        && !isEcommerceReturnReceived(row);
}

// Notion has no item quantities: matching never asserts contents or modifies stock.
export function reconcileEcommerceReturns({ sources = [], receipts = [], events = [], sync = {} } = {}) {
    const sourceGroups = new Map();
    const receiptGroups = new Map();
    const latestEvents = new Map();
    const key = value => normalizeEcommerceTrackingCode(value);
    const group = (map, code, row) => {
        if (code) map.set(code, [...(map.get(code) || []), row]);
    };
    for (const source of sources) group(sourceGroups, key(source.tracking_code), source);
    const shopeeReceipts = receipts.filter(row => String(row.ecommerce_platform).trim().toLowerCase() === 'shopee');
    for (const receipt of shopeeReceipts) group(receiptGroups, key(receipt.tracking_code), receipt);
    // Database supplies ascending sequence; do not rely on client clock or UUID ordering.
    for (const event of [...events].sort((a, b) => Number(a.sequence) - Number(b.sequence))) latestEvents.set(event.case_key, event);
    const result = sources.map(source => {
        const tracking = key(source.tracking_code);
        const linked = receiptGroups.get(tracking) || [];
        const live = linked.filter(row => row.status === 'completed');
        let status = live.length === 1 ? 'matched' : 'missing_receipt';
        let reason = live.length ? 'Có phiếu nhận còn hiệu lực; chưa đối chiếu mặt hàng/số lượng.' : 'Chưa có phiếu nhận còn hiệu lực, không đồng nghĩa đã mất hàng.';
        if (!tracking || (sourceGroups.get(tracking)?.length || 0) > 1 || live.length > 1 || source.source_missing) {
            status = 'review';
            reason = !tracking ? 'Thiếu mã vận đơn.' : source.source_missing ? 'Dòng không còn trong lần đọc Notion gần nhất; giữ lại để kiểm tra.' : 'Trùng mã vận đơn; không tự ghép phiếu.';
        } else if (!live.length && /yêu cầu bị huỷ|yêu cầu bị hủy|không cần trả hàng/i.test(source.marketplace_status || '')) {
            status = 'review';
            reason = 'Trạng thái sàn chưa chứng minh có hàng phải hoàn về.';
        }
        return { case_key: `notion:${source.id}`, tracking_code: source.tracking_code, source, receipts: linked, status, reason };
    });
    for (const receipt of shopeeReceipts) {
        if (receipt.status !== 'completed' || sourceGroups.has(key(receipt.tracking_code))) continue;
        const ambiguous = !key(receipt.tracking_code) || (receiptGroups.get(key(receipt.tracking_code)) || []).filter(r => r.status === 'completed').length > 1;
        result.push({ case_key: `pos:${receipt.id}`, tracking_code: receipt.tracking_code, source: null, receipts: [receipt],
            status: ambiguous || !sync.last_success_at ? 'review' : 'missing_source',
            reason: !sync.last_success_at ? 'Chưa đồng bộ Notion thành công; chưa thể kết luận thiếu trên sàn.' : ambiguous ? 'Thiếu/trùng mã vận đơn.' : 'Chưa thấy trong bản Notion đã đồng bộ.' });
    }
    return result.map(row => {
        // A POS-only case can later gain a Notion row. Keep its earlier follow-up visible.
        const related = [row.case_key, ...row.receipts.map(r => `pos:${r.id}`)]
            .map(k => latestEvents.get(k)).filter(Boolean).sort((a, b) => Number(b.sequence) - Number(a.sequence));
        return { ...row, followup: related[0] || null };
    });
}

export function filterReconciliationRows(rows, { search = '', shop = '', status = 'attention', followup = '', category = '', month = '' } = {}) {
    const term = search.trim().toLocaleLowerCase('vi');
    return rows.filter(row => {
        if (month && getReconciliationRowMonthKey(row) !== month) return false;
        let matchesStatus = true;
        if (status === 'pending_receive') {
            matchesStatus = isEcommerceReturnPending(row);
        } else if (status === 'received') {
            matchesStatus = isEcommerceReturnReceived(row);
        } else if (status === 'attention') {
            matchesStatus = row.status !== 'matched';
        } else if (status) {
            matchesStatus = row.status === status;
        }
        const rowCategory = classifyEcommerceReturnCategory(row).key;
        return (!shop || row.source?.shop === shop)
            && matchesStatus
            && (!category || rowCategory === category)
            && (!followup || (row.followup?.status || 'open') === followup)
            && (!term || [row.tracking_code, row.source?.order_code, ...row.receipts.map(r => r.return_code)].some(v => String(v || '').toLocaleLowerCase('vi').includes(term)));
    });
}
