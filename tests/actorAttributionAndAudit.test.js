const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = process.cwd();

function runModuleCheck(script) {
    execFileSync('node', ['--input-type=module', '-e', script], {
        cwd: ROOT,
        stdio: 'pipe'
    });
}

describe('employee actor attribution across orders, inventory, cashbook, and audit logs', () => {
    test('buildEmployeeNameLookup resolves both employee.id and auth_user_id', () => {
        runModuleCheck(`
            import assert from 'node:assert/strict';
            import {
                buildEmployeeNameLookup,
                fetchEmployeeActorDirectory
            } from './js/features/employees/employeeDirectoryService.js';

            const client = {
                rpc: async (name) => ({
                    data: name === 'get_employee_actor_directory' ? [
                        { id: 'emp-hung', auth_user_id: 'auth-hung', name: 'Hùng', role: 'manager', status: 'active' },
                        { id: 'emp-long', auth_user_id: 'auth-long', name: 'Long', role: 'manager', status: 'active' }
                    ] : [],
                    error: null
                })
            };

            const actors = await fetchEmployeeActorDirectory(client);
            const lookup = buildEmployeeNameLookup(actors);

            assert.equal(lookup.get('emp-hung'), 'Hùng');
            assert.equal(lookup.get('auth-hung'), 'Hùng');
            assert.equal(lookup.get('emp-long'), 'Long');
            assert.equal(lookup.get('auth-long'), 'Long');
        `);
    });

    test('migration 111 creates authenticated audit_logs, get_employee_actor_directory, and stamps editor name', () => {
        const sql = fs.readFileSync(
            path.join(ROOT, 'supabase/migrations/111_employee_actor_directory_and_audit.sql'),
            'utf8'
        );
        expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_employee_actor_directory()');
        expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.get_employee_actor_directory() TO authenticated');
        expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.audit_logs');
        expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('v_actor_name');
        expect(sql).toContain('auth.uid()');
    });

    test('UI and services attribute internal issue, cashbook, and orders to the signed-in employee', () => {
        const cashbookSvc = fs.readFileSync(path.join(ROOT, 'js/features/inventory/internalIssueCashbookService.js'), 'utf8');
        const invCtrl = fs.readFileSync(path.join(ROOT, 'js/features/inventory/inventoryController.js'), 'utf8');
        const invHtml = fs.readFileSync(path.join(ROOT, 'pages/inventory.html'), 'utf8');
        const invoicesCtrl = fs.readFileSync(path.join(ROOT, 'js/features/pos/invoicesController.js'), 'utf8');
        const invoicesHtml = fs.readFileSync(path.join(ROOT, 'pages/invoices.html'), 'utf8');

        expect(cashbookSvc).toContain('getCurrentLoggedInPerformerName()');
        expect(invCtrl).toContain('resolveDocumentActorName(doc)');
        expect(invCtrl).toContain('docDetailActor');
        expect(invCtrl).toContain("logActivity('internal_use'");
        expect(invHtml).toContain('id="docDetailActor"');
        expect(invoicesCtrl).toContain('resolveOrderSellerName(order)');
        expect(invoicesCtrl).toContain('modalSellerName');
        expect(invoicesHtml).toContain('id="modalSellerName"');
    });
});
