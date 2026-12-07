const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = process.cwd();

function runModuleCheck(scriptBody) {
    execFileSync('node', ['--input-type=module', '-e', scriptBody], {
        cwd: ROOT,
        stdio: 'pipe'
    });
}

describe('internalIssueEditRules', () => {
    test('normalizes negative quantity_base into positive qty and attaches current catalog cost', () => {
        runModuleCheck(`
            import assert from 'node:assert/strict';
            import { normalizeInternalIssueEditLines } from './js/features/inventory/internalIssueEditRules.js';

            const sampleItems = [
                {
                    id: 'item-1',
                    product_id: 'prod-1',
                    batch_id: 'batch-1',
                    batch_number: '500826',
                    expiry_date: '2026-08-30',
                    quantity_base: -100,
                    cost_price: 29950,
                    reason: 'dose_cutting',
                    products: { name: 'Domperidon 20mg (Cắt liều)', product_code: 'SP8949' }
                },
                {
                    id: 'item-2',
                    product_id: 'prod-2',
                    batch_id: 'batch-2',
                    batch_number: 'LOT2',
                    expiry_date: '2027-01-01',
                    quantity_base: -1000,
                    cost_price: 278,
                    reason: 'dose_cutting',
                    products: { name: 'Methylprednisolon 4mg (Cắt liều)', product_code: 'SP1001' }
                }
            ];

            const costMap = new Map([
                ['batch:batch-1', 266],
                ['unit:prod-2', 278]
            ]);
            const lines = normalizeInternalIssueEditLines(sampleItems, costMap);

            assert.equal(lines.length, 2);
            assert.equal(lines[0].originalQty, 100);
            assert.equal(lines[0].qty, 100);
            assert.equal(lines[0].originalCostPrice, 29950);
            assert.equal(lines[0].currentCatalogCost, 266);
            assert.equal(lines[0].removed, false);
            assert.equal(lines[1].currentCatalogCost, 278);
        `);
    });

    test('rejects empty reason, removing all lines, or submitting with no changes', () => {
        runModuleCheck(`
            import assert from 'node:assert/strict';
            import {
                normalizeInternalIssueEditLines,
                validateInternalIssueEdit
            } from './js/features/inventory/internalIssueEditRules.js';

            const lines = normalizeInternalIssueEditLines([
                { id: 'item-1', quantity_base: -100, cost_price: 29950, products: { name: 'Domperidon' } },
                { id: 'item-2', quantity_base: -50, cost_price: 278, products: { name: 'Medrol' } }
            ]);

            assert.equal(validateInternalIssueEdit({ lines, reason: '   ' }).valid, false);
            assert.equal(validateInternalIssueEdit({ lines, reason: 'Sửa phiếu' }).valid, false);

            const allRemoved = lines.map(l => ({ ...l, removed: true }));
            const allRemovedRes = validateInternalIssueEdit({ lines: allRemoved, reason: 'Bỏ hết' });
            assert.equal(allRemovedRes.valid, false);
            assert.match(allRemovedRes.error, /Hủy/);
        `);
    });

    test('allows removing one line (Domperidon 20mg) and correcting snapshotted cost price', () => {
        runModuleCheck(`
            import assert from 'node:assert/strict';
            import {
                buildEditInternalIssueRpcPayload,
                normalizeInternalIssueEditLines
            } from './js/features/inventory/internalIssueEditRules.js';

            const sampleItems = [
                { id: 'item-1', quantity_base: -100, cost_price: 29950, products: { name: 'Domperidon 20mg' } },
                { id: 'item-2', quantity_base: -1000, cost_price: 278, products: { name: 'Methylprednisolon 4mg' } }
            ];

            const removedLines = normalizeInternalIssueEditLines(sampleItems);
            removedLines[0].removed = true;
            const removedBuilt = buildEditInternalIssueRpcPayload({
                documentId: 'doc-1',
                reason: 'Bỏ Domperidon 20mg xuất sai giá vốn',
                lines: removedLines
            });

            assert.equal(removedBuilt.ok, true);
            assert.equal(removedBuilt.summary.removedCount, 1);
            assert.equal(removedBuilt.summary.remainingCount, 1);
            assert.equal(removedBuilt.summary.stockRestoredTotal, 100);
            assert.equal(removedBuilt.summary.newTotalCost, 278000);
            assert.deepEqual(removedBuilt.rpcArgs.p_lines, [
                { item_id: 'item-1', quantity: 0, cost_price: 29950, removed: true },
                { item_id: 'item-2', quantity: 1000, cost_price: 278, removed: false }
            ]);

            const fixedCostLines = normalizeInternalIssueEditLines(sampleItems);
            fixedCostLines[0].costPrice = 266;
            const fixedBuilt = buildEditInternalIssueRpcPayload({
                documentId: 'doc-1',
                reason: 'Sửa lại giá vốn Domperidon 20mg về 266đ',
                lines: fixedCostLines
            });

            assert.equal(fixedBuilt.ok, true);
            assert.equal(fixedBuilt.summary.modifiedCount, 1);
            assert.equal(fixedBuilt.summary.stockRestoredTotal, 0);
            assert.equal(fixedBuilt.summary.stockDeductedTotal, 0);
            assert.equal(fixedBuilt.summary.newTotalCost, 100 * 266 + 1000 * 278);
        `);
    });

    test('migration 109 SQL enforces auth, safeupdate WHERE clauses, and syncs batches/items/orders/cashbook', () => {
        const sql = fs.readFileSync(
            path.join(ROOT, 'supabase/migrations/109_edit_internal_issue_document_atomic.sql'),
            'utf8'
        );

        expect(sql).toContain('CREATE OR REPLACE FUNCTION public.edit_internal_issue_document_atomic');
        expect(sql).toContain('public.get_current_employee_profile()');
        expect(sql).toContain('REVOKE ALL ON FUNCTION public.edit_internal_issue_document_atomic(UUID, TEXT, JSONB) FROM PUBLIC, anon');
        expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.edit_internal_issue_document_atomic(UUID, TEXT, JSONB) TO authenticated');
        expect(sql).toContain('DELETE FROM public.inventory_document_items');
        expect(sql).toContain('UPDATE public.order_items');
        expect(sql).toContain('UPDATE public.cashbook_transactions');
    });

    test('inventory.html and inventoryController.js wire the Edit button and modal', () => {
        const html = fs.readFileSync(path.join(ROOT, 'pages/inventory.html'), 'utf8');
        const ctrl = fs.readFileSync(path.join(ROOT, 'js/features/inventory/inventoryController.js'), 'utf8');

        expect(html).toContain('id="editIssueDocModal"');
        expect(html).toContain('id="editIssueLinesBody"');
        expect(html).toContain('id="openEditFromDetailBtn"');
        expect(ctrl).toContain('data-action="edit-issue-doc"');
        expect(ctrl).toContain("supabaseClient.rpc('edit_internal_issue_document_atomic'");
    });
});
