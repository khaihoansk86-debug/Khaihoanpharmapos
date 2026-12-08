import { timingSafeEqual } from 'node:crypto';
import { createEmployeeAuthAdminClient, sendNoStore } from './employee-auth-api-service.js';
import { syncNotionReturns, updateNotionReturnFollowup } from '../server/notionReturnSync.js';

export function canReadReconciliation(employee) {
    if (employee?.status !== 'active') return false;
    const permissions = employee.permissions;
    return employee.role === 'admin' || (Array.isArray(permissions) && permissions.includes('access_invoices'))
        || ((!permissions || (Array.isArray(permissions) && !permissions.length)) && ['manager', 'staff'].includes(employee.role));
}

export function isCronToken(token, secret) {
    if (!secret || !token) return false;
    const a = Buffer.from(token), b = Buffer.from(secret);
    return a.length === b.length && timingSafeEqual(a, b);
}

function parseJsonBody(rawBody) {
    if (!rawBody) return {};
    if (typeof rawBody === 'object' && !Array.isArray(rawBody)) return rawBody;
    if (typeof rawBody === 'string') {
        try { return JSON.parse(rawBody); } catch { return {}; }
    }
    return {};
}

export function createReconciliationSyncHandler({
    createClient = createEmployeeAuthAdminClient,
    sync = syncNotionReturns,
    updateFollowup = updateNotionReturnFollowup,
    env = process.env
} = {}) {
    return async (req, res) => {
        if (!['GET', 'POST'].includes(req.method)) {
            res.setHeader('Allow', 'GET, POST');
            return sendNoStore(res, 405, { error: 'Method Not Allowed' });
        }
        const token = /^Bearer (\S+)$/.exec(String(req.headers?.authorization || ''))?.[1];
        if (!token) return sendNoStore(res, 401, { error: 'Cần đăng nhập.' });
        const client = createClient();
        if (!client) return sendNoStore(res, 503, { error: 'Chưa cấu hình kết nối backend.' });
        try {
            // Scheduled GET is reserved for CRON_SECRET; user-triggered sync/update is POST.
            if (req.method === 'GET') {
                if (!isCronToken(token, env.CRON_SECRET)) return sendNoStore(res, 401, { error: 'Unauthorized' });
            } else {
                const { data, error } = await client.auth.getUser(token);
                if (error || !data?.user?.id) return sendNoStore(res, 401, { error: 'Phiên đăng nhập không hợp lệ.' });
                const profile = await client.from('employees').select('role,status,permissions').eq('auth_user_id', data.user.id).maybeSingle();
                if (profile.error || !canReadReconciliation(profile.data)) return sendNoStore(res, 403, { error: 'Không có quyền xem hóa đơn.' });
            }
            if (!env.NOTION_RETURN_TOKEN) return sendNoStore(res, 503, { error: 'Chưa cấu hình quyền đọc/ghi Notion trên backend.' });

            const body = req.method === 'POST' ? parseJsonBody(req.body) : {};
            if (req.method === 'POST' && body.action === 'update_followup') {
                try {
                    const updated = await updateFollowup(client, {
                        token: env.NOTION_RETURN_TOKEN,
                        pageId: body.pageId,
                        followupLabel: body.followupLabel || 'Đã nhận lại hàng'
                    });
                    return sendNoStore(res, 200, updated);
                } catch (err) {
                    const statusCode = /INVALID_/.test(err?.message || '') ? 400 : 502;
                    return sendNoStore(res, statusCode, { error: `Chưa cập nhật được trạng thái sang Notion (${err?.message || 'lỗi mạng'}).` });
                }
            }

            const result = await sync(client, { token: env.NOTION_RETURN_TOKEN });
            return sendNoStore(res, result.busy ? 202 : 200, result);
        } catch {
            return sendNoStore(res, 502, { error: 'Đồng bộ chưa thành công. Dữ liệu cũ được giữ nguyên; kiểm tra cấu hình Notion, migration và thử lại.' });
        }
    };
}

export default createReconciliationSyncHandler();
