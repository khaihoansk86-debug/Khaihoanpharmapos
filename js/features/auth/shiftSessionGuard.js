const TIME_ZONE = 'Asia/Ho_Chi_Minh';
export const SHIFT_OVERRIDE_STORAGE_KEY = 'pos_shift_switch_override_v1';

function timeToSeconds(value) {
    const parts = String(value || '').split(':').map(Number);
    return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
}

export function vietnamDateKey(date = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(date);
}

function isTimeInInterval(timeSec, startSec, endSec) {
    if (endSec >= startSec) return timeSec >= startSec && timeSec < endSec;
    return timeSec >= startSec || timeSec < endSec;
}

export function findActiveShiftForTime(shifts = [], date = new Date()) {
    const dateKey = vietnamDateKey(date);
    const timeParts = new Intl.DateTimeFormat('en-GB', {
        timeZone: TIME_ZONE,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(date);
    const time = Object.fromEntries(timeParts.map(part => [part.type, part.value]));
    const currentSec = timeToSeconds(`${time.hour}:${time.minute}:${time.second}`);

    return (shifts || [])
        .filter(shift => shift
            && shift.shift_date === dateKey
            && shift.status === 'worked'
            && shift.is_closed !== true
            && shift.employee_id
            && shift.start_time
            && shift.end_time
            && isTimeInInterval(
                currentSec,
                timeToSeconds(shift.start_time),
                timeToSeconds(shift.end_time)
            ))
        .sort((left, right) => timeToSeconds(left.start_time) - timeToSeconds(right.start_time))[0] || null;
}

export function buildShiftSwitchPromptKey(activeShift, date = new Date()) {
    if (!activeShift?.employee_id) return null;
    return [
        activeShift.shift_date || vietnamDateKey(date),
        activeShift.id || activeShift.employee_id,
        activeShift.start_time || '',
        activeShift.end_time || ''
    ].join(':');
}

export function readShiftSwitchOverride(storage = globalThis.localStorage) {
    try {
        const raw = storage?.getItem?.(SHIFT_OVERRIDE_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || !parsed.shiftKey || !parsed.employeeId) {
            return null;
        }
        return parsed;
    } catch {
        return null;
    }
}

export function saveShiftSwitchOverride({
    activeShift,
    employeeId,
    now = new Date()
} = {}, storage = globalThis.localStorage) {
    const shiftKey = buildShiftSwitchPromptKey(activeShift, now);
    if (!shiftKey || !employeeId) return null;
    const payload = {
        shiftKey,
        employeeId: String(employeeId),
        confirmedAt: now instanceof Date ? now.toISOString() : new Date().toISOString()
    };
    try {
        storage?.setItem?.(SHIFT_OVERRIDE_STORAGE_KEY, JSON.stringify(payload));
    } catch {
        // Ignore storage quota / private mode failures gracefully.
    }
    return payload;
}

export function clearShiftSwitchOverride(storage = globalThis.localStorage) {
    try {
        storage?.removeItem?.(SHIFT_OVERRIDE_STORAGE_KEY);
    } catch {
        // Ignore storage failures.
    }
}

export function isShiftSwitchOverridden({
    currentEmployeeId,
    activeShift,
    override,
    now = new Date()
} = {}) {
    if (!activeShift?.employee_id || !currentEmployeeId || !override?.shiftKey || !override?.employeeId) {
        return false;
    }
    const shiftKey = buildShiftSwitchPromptKey(activeShift, now);
    return Boolean(
        shiftKey
        && String(override.shiftKey) === String(shiftKey)
        && String(override.employeeId) === String(currentEmployeeId)
    );
}

export function shouldPromptShiftSwitch({
    currentEmployeeId,
    activeShift,
    override = null,
    now = new Date()
} = {}) {
    if (!activeShift?.employee_id) return false;
    if (String(activeShift.employee_id) === String(currentEmployeeId || '')) return false;
    if (isShiftSwitchOverridden({ currentEmployeeId, activeShift, override, now })) return false;
    return true;
}

export function sortEmployeesForShiftSwitch(employees = [], targetEmployeeId = null) {
    const targetId = targetEmployeeId ? String(targetEmployeeId) : '';
    return [...(employees || [])]
        .filter(Boolean)
        .map((emp, index) => ({
            ...emp,
            isScheduledForShift: Boolean(targetId && String(emp.id) === targetId),
            _originalIndex: index
        }))
        .sort((left, right) => {
            if (left.isScheduledForShift !== right.isScheduledForShift) {
                return left.isScheduledForShift ? -1 : 1;
            }
            return left._originalIndex - right._originalIndex;
        })
        .map(({ _originalIndex, ...emp }) => emp);
}

export function shouldEnforceShiftAccount({ pageType = '', pathname = '' } = {}) {
    const normalizedPath = String(pathname || '').toLowerCase();
    return pageType === 'pos'
        || normalizedPath.includes('pos.html')
        || normalizedPath.includes('stocktake.html');
}

export async function resolveActiveShiftNow(client, now = new Date()) {
    if (!client?.from) return null;
    try {
        const dateKey = vietnamDateKey(now);
        const { data, error } = await client
            .from('employee_shifts')
            .select('id, employee_id, shift_date, shift_name, start_time, end_time, status, is_closed')
            .eq('shift_date', dateKey)
            .eq('status', 'worked');
        if (error) return null;
        return findActiveShiftForTime(data || [], now);
    } catch {
        return null;
    }
}

export async function syncShiftSwitchOverrideForSession(
    client,
    employee,
    { now = new Date(), activeShift: providedShift = null } = {},
    storage = globalThis.localStorage
) {
    if (!employee?.id) {
        clearShiftSwitchOverride(storage);
        return null;
    }
    const activeShift = providedShift || await resolveActiveShiftNow(client, now);
    if (activeShift?.employee_id && String(employee.id) !== String(activeShift.employee_id)) {
        return saveShiftSwitchOverride({ activeShift, employeeId: employee.id, now }, storage);
    }
    clearShiftSwitchOverride(storage);
    return null;
}

export async function promptForActiveShiftEmployee({
    client,
    currentEmployeeId,
    now = new Date(),
    storage = globalThis.sessionStorage,
    overrideStorage = globalThis.localStorage,
    enforce = false,
    openSwitchModal,
    onMatchedOrUnlocked
} = {}) {
    if (!client?.from || !currentEmployeeId) return { status: 'skipped' };

    const dateKey = vietnamDateKey(now);
    const { data, error } = await client
        .from('employee_shifts')
        .select('id, employee_id, shift_date, shift_name, start_time, end_time, status, is_closed')
        .eq('shift_date', dateKey)
        .eq('status', 'worked');
    if (error) return { status: 'unavailable', error };

    const activeShift = findActiveShiftForTime(data || [], now);
    const override = readShiftSwitchOverride(overrideStorage);
    const overridden = isShiftSwitchOverridden({
        currentEmployeeId,
        activeShift,
        override,
        now
    });

    if (!shouldPromptShiftSwitch({ currentEmployeeId, activeShift, override, now })) {
        if (typeof onMatchedOrUnlocked === 'function') {
            onMatchedOrUnlocked({ activeShift, isOverridden: overridden });
        }
        return {
            status: overridden ? 'overridden' : 'matched',
            activeShift,
            isOverridden: overridden
        };
    }

    if (!enforce) {
        const promptKey = buildShiftSwitchPromptKey(activeShift, now);
        if (storage?.getItem?.('pos_shift_switch_prompt') === promptKey) {
            return { status: 'already_prompted', activeShift };
        }
        storage?.setItem?.('pos_shift_switch_prompt', promptKey);
    }

    if (typeof openSwitchModal !== 'function') {
        return { status: 'prompt_unavailable', activeShift };
    }
    await openSwitchModal({
        targetEmployeeId: activeShift.employee_id,
        shift: activeShift,
        activeShift,
        autoPrompt: true,
        mandatory: enforce === true
    });
    return { status: enforce ? 'enforced' : 'prompted', activeShift };
}
