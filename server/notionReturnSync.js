import { setTimeout as delay } from 'node:timers/promises';

export const NOTION_RETURN_SOURCE = '3f070655-a9aa-8136-9277-000b9458270e';
const MAX_ROWS = 5000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const columns = {
    'Mã đơn hàng': 'title', 'Mã vận đơn': 'rich_text', 'Profile': 'rich_text',
    'Trạng thái Shopee': 'rich_text', 'Vận chuyển chiều giao hàng': 'rich_text',
    'Xử lý': 'select', 'Phát hiện lúc': 'date', 'Cập nhật lúc': 'date'
};

function textProperty(properties, name) {
    const value = properties[name];
    if (value?.type !== columns[name]) throw new Error('NOTION_SCHEMA_CHANGED');
    if (!Array.isArray(value[value.type])) throw new Error('NOTION_INVALID_RESPONSE');
    const text = value[value.type].map(part => part.plain_text ?? part.text?.content ?? '').join('');
    if (text.length > 1000) throw new Error('NOTION_FIELD_TOO_LONG');
    return text.trim();
}

export function parseNotionReturn(page) {
    if (!UUID.test(page?.id || '')) throw new Error('NOTION_INVALID_RESPONSE');
    const p = page.properties || {};
    for (const [name, type] of Object.entries(columns)) {
        if (p[name]?.type !== type) throw new Error('NOTION_SCHEMA_CHANGED');
    }
    const date = name => {
        const raw = p[name].date?.start;
        if (!raw) return null;
        if (!Number.isFinite(Date.parse(raw))) throw new Error('NOTION_INVALID_DATE');
        return new Date(raw).toISOString();
    };
    return { id: page.id, order_code: textProperty(p, 'Mã đơn hàng'), tracking_code: textProperty(p, 'Mã vận đơn'),
        shop: textProperty(p, 'Profile'), marketplace_status: textProperty(p, 'Trạng thái Shopee'),
        shipping_status: textProperty(p, 'Vận chuyển chiều giao hàng'), source_followup: p['Xử lý'].select?.name || '',
        detected_at: date('Phát hiện lúc'), source_updated_at: date('Cập nhật lúc') };
}

export async function readNotionReturns({ token, fetchImpl = fetch, signal } = {}) {
    if (!token) throw new Error('NOTION_NOT_CONFIGURED');
    const headers = { Authorization: `Bearer ${token}`, 'Notion-Version': '2025-09-03', 'Content-Type': 'application/json' };
    let lastRequestAt = 0;
    const call = async (path, options = {}) => {
        for (let attempt = 0; ; attempt++) {
            // Notion's average limit is 3 requests/second; pacing also covers paginated scans.
            await delay(Math.max(0, 350 - (Date.now() - lastRequestAt)), undefined, { signal });
            lastRequestAt = Date.now();
            const response = await fetchImpl(`https://api.notion.com/v1/${path}`, { ...options, headers, signal });
            if (response.ok) return response.json();
            const retryAfter = Number(response.headers?.get?.('retry-after') || 1);
            if (attempt < 2 && (response.status === 429 || response.status >= 500)
                && Number.isFinite(retryAfter) && retryAfter >= 0 && retryAfter <= 10) {
                await delay(Math.max(350, retryAfter * 1000), undefined, { signal });
                continue;
            }
            throw new Error(response.status === 429 ? 'NOTION_RATE_LIMITED' : `NOTION_HTTP_${response.status}`);
        }
    };
    const schema = await call(`data_sources/${NOTION_RETURN_SOURCE}`);
    for (const [name, type] of Object.entries(columns)) {
        if (schema.properties?.[name]?.type !== type) throw new Error('NOTION_SCHEMA_CHANGED');
    }
    const rows = [], ids = new Set(), cursors = new Set();
    let cursor;
    do {
        const data = await call(`data_sources/${NOTION_RETURN_SOURCE}/query`, {
            method: 'POST', body: JSON.stringify({ page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) })
        });
        if (!Array.isArray(data.results) || typeof data.has_more !== 'boolean') throw new Error('NOTION_INVALID_RESPONSE');
        for (const page of data.results) {
            if (page.archived || page.in_trash) continue;
            const row = parseNotionReturn(page);
            if (ids.has(row.id)) throw new Error('NOTION_DUPLICATE_PAGE');
            ids.add(row.id);
            // Empty Notion placeholder pages are not marketplace orders.
            if (!row.order_code && !row.tracking_code && !row.shop && !row.marketplace_status && !row.shipping_status && !row.source_followup) continue;
            rows.push(row);
        }
        if (rows.length > MAX_ROWS) throw new Error('NOTION_ROW_LIMIT'); // Fail, never publish a truncated list.
        cursor = data.has_more ? data.next_cursor : null;
        if (data.has_more && (!cursor || cursors.has(cursor))) throw new Error('NOTION_INVALID_CURSOR');
        if (cursor) cursors.add(cursor);
        if (cursors.size > 100) throw new Error('NOTION_PAGE_LIMIT');
    } while (cursor);
    return rows;
}

export const ALLOWED_NOTION_FOLLOWUPS = new Set([
    'Đã nhận lại hàng',
    'Chưa xử lý',
    'Đã báo shipper gửi lại hàng',
    'Mới'
]);

export async function updateNotionReturnFollowup(client, {
    token,
    pageId,
    followupLabel = 'Đã nhận lại hàng',
    fetchImpl = fetch,
    signal
} = {}) {
    if (!token) throw new Error('NOTION_NOT_CONFIGURED');
    if (!UUID.test(pageId || '')) throw new Error('INVALID_NOTION_PAGE_ID');
    const cleanLabel = String(followupLabel || '').trim();
    if (!ALLOWED_NOTION_FOLLOWUPS.has(cleanLabel)) throw new Error('INVALID_NOTION_FOLLOWUP');

    const response = await fetchImpl(`https://api.notion.com/v1/pages/${pageId}`, {
        method: 'PATCH',
        headers: {
            Authorization: `Bearer ${token}`,
            'Notion-Version': '2025-09-03',
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            properties: {
                'Xử lý': { select: { name: cleanLabel } }
            }
        }),
        signal: signal || AbortSignal.timeout(15000)
    });

    if (!response.ok) {
        throw new Error(response.status === 429 ? 'NOTION_RATE_LIMITED' : `NOTION_HTTP_${response.status}`);
    }

    if (client?.from) {
        const { error: updateErr } = await client
            .from('ecommerce_return_sources')
            .update({ source_followup: cleanLabel, synced_at: new Date().toISOString() })
            .eq('id', pageId);
        if (updateErr) throw updateErr;
    }

    return { ok: true, pageId, followupLabel: cleanLabel };
}

export async function syncNotionReturns(client, { token, fetchImpl = fetch } = {}) {
    if (!token) throw new Error('NOTION_NOT_CONFIGURED');
    const { data: lease, error } = await client.rpc('begin_ecommerce_reconciliation_sync');
    if (error) throw error;
    if (!lease) return { busy: true };
    try {
        const rows = await readNotionReturns({ token, fetchImpl, signal: AbortSignal.timeout(45000) });
        const result = await client.rpc('finish_ecommerce_reconciliation_sync', { p_lease: lease, p_rows: rows, p_error: null });
        if (result.error) throw result.error;
        return { busy: false, count: rows.length };
    } catch (error) {
        // Persist only known codes, never upstream response bodies or credentials.
        const code = /^NOTION_[A-Z0-9_]+$/.test(error.message) ? error.message : 'SYNC_FAILED';
        await client.rpc('finish_ecommerce_reconciliation_sync', { p_lease: lease, p_rows: null, p_error: code });
        throw new Error(code);
    }
}
