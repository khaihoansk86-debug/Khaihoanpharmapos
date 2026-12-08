import { supabaseClient } from '../../core/supabase.js';

async function rpc(name, args) {
    if (!supabaseClient) throw new Error('Supabase chưa được kết nối.');
    const { data, error } = await supabaseClient.rpc(name, args).abortSignal(AbortSignal.timeout(25000));
    if (error) {
        if (error.code === 'PGRST202' || error.code === '42P01') throw new Error('Chưa triển khai database đối chiếu (migration 106).');
        if (error.message?.includes('EVENT_CHANGED_REFRESH')) throw new Error('Nhân viên khác vừa cập nhật. Đóng và mở lại chi tiết để xem lịch sử trước khi ghi tiếp.');
        throw new Error(error.code === '42501' ? 'Tài khoản không có quyền đối chiếu hoàn sàn.' : 'Không thể tải/lưu đối chiếu. Kiểm tra kết nối và thử lại.');
    }
    return data;
}

export const reconciliationService = {
    load: () => rpc('get_ecommerce_reconciliation'),
    detail: (key, before = null) => rpc('get_ecommerce_reconciliation_detail', { p_case_key: key, p_before: before }),
    save: event => rpc('add_ecommerce_reconciliation_event', event),
    async sync() {
        if (!supabaseClient) throw new Error('Supabase chưa được kết nối.');
        const { data, error } = await supabaseClient.auth.getSession();
        if (error || !data?.session?.access_token) throw new Error('Vui lòng đăng nhập lại.');
        const response = await fetch('/api/ecommerce-return-sync', {
            method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}` },
            signal: AbortSignal.timeout(60000)
        });
        const result = await response.json().catch(() => { throw new Error('API đồng bộ Notion chưa sẵn sàng trên máy chủ.'); });
        if (!response.ok) throw new Error(result.error || 'Đồng bộ Notion thất bại.');
        return result;
    },
    async markNotionFollowup(pageId, followupLabel = 'Đã nhận lại hàng') {
        if (!supabaseClient) throw new Error('Supabase chưa được kết nối.');
        const { data, error } = await supabaseClient.auth.getSession();
        if (error || !data?.session?.access_token) throw new Error('Vui lòng đăng nhập lại.');
        const response = await fetch('/api/ecommerce-return-sync', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${data.session.access_token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                action: 'update_followup',
                pageId,
                followupLabel
            }),
            signal: AbortSignal.timeout(20000)
        });
        const result = await response.json().catch(() => { throw new Error('API cập nhật Notion chưa sẵn sàng trên máy chủ.'); });
        if (!response.ok) throw new Error(result.error || 'Cập nhật Notion thất bại.');
        return result;
    }
};
