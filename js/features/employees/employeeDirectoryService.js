export async function fetchEmployeeDirectory(client) {
    if (!client?.rpc) throw new Error('Supabase chưa được kết nối.');

    const { data, error } = await client.rpc('get_employee_directory');
    if (error) throw new Error(error.message || 'Không thể tải danh bạ nhân viên.');
    return data || [];
}

export async function fetchEmployeeActorDirectory(client) {
    if (!client?.rpc) return [];

    const { data, error } = await client.rpc('get_employee_actor_directory');
    if (!error && Array.isArray(data)) {
        return data;
    }

    // Fallback gracefully before migration 111 is applied on a target DB
    const fallback = await client.rpc('get_employee_directory');
    if (fallback.error) return [];
    return fallback.data || [];
}

export function buildEmployeeNameLookup(actors = []) {
    const map = new Map();
    for (const actor of actors || []) {
        if (!actor?.name) continue;
        if (actor.id) map.set(String(actor.id), actor.name);
        if (actor.auth_user_id) map.set(String(actor.auth_user_id), actor.name);
    }
    return map;
}

/**
 * Load active accounts for the shared POS register account switcher.
 * This uses a protected RPC because employee-row RLS intentionally limits
 * non-admin profile reads to the signed-in employee.
 */
export async function fetchEmployeeAccountDirectory(client) {
    if (!client?.rpc) throw new Error('Supabase chưa được kết nối.');

    const { data, error } = await client.rpc('get_employee_account_directory');
    if (error) throw new Error(error.message || 'Không thể tải danh sách tài khoản.');
    return data || [];
}
