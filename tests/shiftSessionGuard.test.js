const { execFileSync } = require('child_process');

describe('automatic POS shift account prompt', () => {
    function run(script) {
        execFileSync('node', ['--input-type=module', '-e', script], {
            cwd: process.cwd(),
            stdio: 'pipe'
        });
    }

    test('finds the employee assigned to the current time window', () => {
        run(`
            import assert from 'node:assert/strict';
            import { findActiveShiftForTime } from './js/features/auth/shiftSessionGuard.js';
            const shifts = [
                { id: 'morning', employee_id: 'long', shift_date: '2026-08-15', shift_name: 'Sáng', start_time: '06:30:00', end_time: '13:30:00', status: 'worked' },
                { id: 'afternoon', employee_id: 'hung', shift_date: '2026-08-15', shift_name: 'Chiều', start_time: '13:30:00', end_time: '20:00:00', status: 'worked' }
            ];
            assert.equal(findActiveShiftForTime(shifts, new Date('2026-08-15T04:30:00Z')).employee_id, 'long');
            assert.equal(findActiveShiftForTime(shifts, new Date('2026-08-15T08:00:00Z')).employee_id, 'hung');
        `);
    });

    test('prompts only when the logged-in employee differs from the active shift', () => {
        run(`
            import assert from 'node:assert/strict';
            import { shouldPromptShiftSwitch } from './js/features/auth/shiftSessionGuard.js';
            assert.equal(shouldPromptShiftSwitch({ currentEmployeeId: 'long', activeShift: { employee_id: 'long' } }), false);
            assert.equal(shouldPromptShiftSwitch({ currentEmployeeId: 'admin', activeShift: { employee_id: 'long' } }), true);
        `);
    });

    test('enforces shift account on POS and stocktake pages, and unlocks after shift is closed', () => {
        run(`
            import assert from 'node:assert/strict';
            import {
                findActiveShiftForTime,
                promptForActiveShiftEmployee,
                shouldEnforceShiftAccount
            } from './js/features/auth/shiftSessionGuard.js';

            assert.equal(shouldEnforceShiftAccount({ pageType: 'pos', pathname: '/pages/pos.html' }), true);
            assert.equal(shouldEnforceShiftAccount({ pageType: 'admin', pathname: '/pages/stocktake.html' }), true);
            assert.equal(shouldEnforceShiftAccount({ pageType: 'admin', pathname: '/pages/employees.html' }), false);

            const closedMorning = [
                { id: 'morning', employee_id: 'long', shift_date: '2026-12-05', shift_name: 'Sáng', start_time: '06:30:00', end_time: '13:30:00', status: 'worked', is_closed: true }
            ];
            assert.equal(findActiveShiftForTime(closedMorning, new Date('2026-12-05T04:30:00Z')), null);

            const openShifts = [
                { id: 'morning', employee_id: 'long', shift_date: '2026-12-05', shift_name: 'Sáng', start_time: '06:30:00', end_time: '13:30:00', status: 'worked', is_closed: false },
                { id: 'afternoon', employee_id: 'hung', shift_date: '2026-12-05', shift_name: 'Chiều', start_time: '13:30:00', end_time: '20:00:00', status: 'worked', is_closed: false }
            ];
            const makeClient = (rows) => ({
                from: () => ({
                    select: () => ({
                        eq: () => ({
                            eq: async () => ({ data: rows, error: null })
                        })
                    })
                })
            });

            const calls = [];
            const r1 = await promptForActiveShiftEmployee({
                client: makeClient(openShifts),
                currentEmployeeId: 'admin',
                now: new Date('2026-12-05T04:30:00Z'), // 11:30 VN -> Long's morning shift
                enforce: true,
                openSwitchModal: (opts) => calls.push(opts)
            });
            assert.equal(r1.status, 'enforced');
            assert.equal(calls[0].targetEmployeeId, 'long');
            assert.equal(calls[0].mandatory, true);

            // At 14:00 VN -> Hung's afternoon shift; Long must be forced to switch to Hung
            const r2 = await promptForActiveShiftEmployee({
                client: makeClient(openShifts),
                currentEmployeeId: 'long',
                now: new Date('2026-12-05T07:00:00Z'),
                enforce: true,
                openSwitchModal: (opts) => calls.push(opts)
            });
            assert.equal(r2.status, 'enforced');
            assert.equal(calls[1].targetEmployeeId, 'hung');

            // Once morning shift is closed (is_closed=true), admin is unlocked
            let unlocked = false;
            const r3 = await promptForActiveShiftEmployee({
                client: makeClient(closedMorning),
                currentEmployeeId: 'admin',
                now: new Date('2026-12-05T04:30:00Z'),
                enforce: true,
                openSwitchModal: () => { throw new Error('Should not lock closed shift'); },
                onMatchedOrUnlocked: () => { unlocked = true; }
            });
            assert.equal(r3.status, 'matched');
            assert.equal(unlocked, true);
        `);
    });
});
