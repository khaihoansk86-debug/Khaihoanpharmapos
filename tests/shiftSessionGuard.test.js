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

    test('shows all branch employees ordered with scheduled first and unlocks unexpected substitute for that shift only', () => {
        run(`
            import assert from 'node:assert/strict';
            import fs from 'node:fs';
            import {
                clearShiftSwitchOverride,
                promptForActiveShiftEmployee,
                saveShiftSwitchOverride,
                sortEmployeesForShiftSwitch
            } from './js/features/auth/shiftSessionGuard.js';

            const directory = [
                { id: 'admin', name: 'Anh Khanh', role: 'admin', username: 'admin' },
                { id: 'hung', name: 'Hùng', role: 'manager', username: 'hung' },
                { id: 'long', name: 'Long', role: 'manager', username: 'long' }
            ];
            const ordered = sortEmployeesForShiftSwitch(directory, 'long');
            assert.equal(ordered.length, 3);
            assert.deepEqual(ordered.map(e => e.id), ['long', 'admin', 'hung']);
            assert.equal(ordered[0].isScheduledForShift, true);
            assert.equal(ordered[1].isScheduledForShift, false);

            const morningShift = {
                id: 'shift-morning',
                employee_id: 'long',
                shift_date: '2026-12-08',
                shift_name: 'Sáng',
                start_time: '06:30:00',
                end_time: '13:30:00',
                status: 'worked',
                is_closed: false
            };
            const afternoonShift = {
                id: 'shift-afternoon',
                employee_id: 'hung',
                shift_date: '2026-12-08',
                shift_name: 'Chiều',
                start_time: '13:30:00',
                end_time: '20:00:00',
                status: 'worked',
                is_closed: false
            };

            const mem = new Map();
            const overrideStorage = {
                getItem: k => mem.get(k) ?? null,
                setItem: (k, v) => mem.set(k, v),
                removeItem: k => mem.delete(k)
            };
            const makeClient = (rows) => ({
                from: () => ({
                    select: () => ({
                        eq: () => ({
                            eq: async () => ({ data: rows, error: null })
                        })
                    })
                })
            });

            // Unexpected substitute (Anh Khanh) authenticates for morning shift
            saveShiftSwitchOverride({
                activeShift: morningShift,
                employeeId: 'admin',
                now: new Date('2026-12-08T03:00:00Z') // 10:00 VN
            }, overrideStorage);

            let unlocked = false;
            const resMorning = await promptForActiveShiftEmployee({
                client: makeClient([morningShift, afternoonShift]),
                currentEmployeeId: 'admin',
                now: new Date('2026-12-08T03:30:00Z'), // 10:30 VN (still morning)
                overrideStorage,
                enforce: true,
                openSwitchModal: () => { throw new Error('Substitute already confirmed for morning shift'); },
                onMatchedOrUnlocked: () => { unlocked = true; }
            });
            assert.equal(resMorning.status, 'overridden');
            assert.equal(resMorning.isOverridden, true);
            assert.equal(unlocked, true);

            // When afternoon shift begins (14:00 VN), morning override expires -> prompt triggers again
            const calls = [];
            const resAfternoon = await promptForActiveShiftEmployee({
                client: makeClient([morningShift, afternoonShift]),
                currentEmployeeId: 'admin',
                now: new Date('2026-12-08T07:00:00Z'), // 14:00 VN
                overrideStorage,
                enforce: true,
                openSwitchModal: (opts) => calls.push(opts)
            });
            assert.equal(resAfternoon.status, 'enforced');
            assert.equal(calls.length, 1);
            assert.equal(calls[0].targetEmployeeId, 'hung');

            clearShiftSwitchOverride(overrideStorage);
            assert.equal(mem.size, 0);

            const { syncShiftSwitchOverrideForSession } = await import('./js/features/auth/shiftSessionGuard.js');
            const synced = await syncShiftSwitchOverrideForSession(
                makeClient([morningShift, afternoonShift]),
                { id: 'admin', role: 'admin' },
                { now: new Date('2026-12-08T03:00:00Z') },
                overrideStorage
            );
            assert.equal(synced.employeeId, 'admin');
            const matchedSync = await syncShiftSwitchOverrideForSession(
                makeClient([morningShift, afternoonShift]),
                { id: 'long', role: 'manager' },
                { now: new Date('2026-12-08T03:00:00Z') },
                overrideStorage
            );
            assert.equal(matchedSync, null);
            assert.equal(mem.size, 0);

            const layoutSrc = fs.readFileSync('./js/components/layout.js', 'utf8');
            assert.equal(layoutSrc.includes('sortEmployeesForShiftSwitch(employees, options.targetEmployeeId)'), true);
            assert.equal(layoutSrc.includes('Làm thay ca'), true);
            assert.equal(layoutSrc.includes('btnContinueWithCurrentAdmin'), true);
            assert.equal(layoutSrc.includes('employees.filter(emp => String(emp.id) === String(options.targetEmployeeId))'), false);

            const loginSrc = fs.readFileSync('./js/features/auth/loginController.js', 'utf8');
            assert.equal(loginSrc.includes('syncShiftSwitchOverrideForSession(supabase, data)'), true);
        `);
    });
});
