const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

describe('stocktake 2-mode workflow and Zalo daily audit list loader', () => {
    function runModuleCheck(scriptBody) {
        execFileSync('node', ['--input-type=module', '-e', scriptBody], {
            cwd: process.cwd(),
            stdio: 'pipe'
        });
    }

    test('switches cleanly between by_product and full stocktake lists', () => {
        runModuleCheck(`
            import assert from 'node:assert/strict';
            import {
                STOCKTAKE_MODES,
                getActiveStocktakeProducts
            } from './js/features/stocktake/stocktakeModeRules.js';

            const catalog = [
                { productId: 'p1', productCode: 'SP01', productName: 'Panadol Extra', batches: [{ batchId: 'b1' }] },
                { productId: 'p2', productCode: 'SP02', productName: 'Hapacol 250', batches: [{ batchId: 'b2' }] },
                { productId: 'p3', productCode: 'SP03', productName: 'Berocca', batches: [{ batchId: 'b3' }] }
            ];

            assert.equal(getActiveStocktakeProducts(catalog, { mode: STOCKTAKE_MODES.BY_PRODUCT, selectedProductIds: [] }).length, 0);
            const selected = getActiveStocktakeProducts(catalog, {
                mode: STOCKTAKE_MODES.BY_PRODUCT,
                selectedProductIds: ['p3', 'p1', 'p3', 'unknown']
            });
            assert.deepEqual(selected.map(p => p.productId), ['p3', 'p1']);

            const full = getActiveStocktakeProducts(catalog, {
                mode: STOCKTAKE_MODES.FULL,
                selectedProductIds: ['p1']
            });
            assert.deepEqual(full.map(p => p.productId), ['p1', 'p2', 'p3']);
        `);
    });

    test('matches quick-add queries by option label, code, barcode, or Vietnamese name', () => {
        runModuleCheck(`
            import assert from 'node:assert/strict';
            import {
                findBestMatchingCatalogProduct,
                formatQuickAddOptionLabel
            } from './js/features/stocktake/stocktakeModeRules.js';

            const catalog = [
                { productId: 'p1', productCode: 'SP001', productName: 'Panadol Extra', barcode: '893123456' },
                { productId: 'p2', productCode: 'SP002', productName: 'Panadol Cảm Cúm', barcode: '893999999' },
                { productId: 'p3', productCode: 'SP003', productName: 'Viên ích mẫu', barcode: '' }
            ];

            assert.equal(findBestMatchingCatalogProduct(catalog, 'SP002')?.productId, 'p2');
            assert.equal(findBestMatchingCatalogProduct(catalog, '893123456')?.productId, 'p1');
            assert.equal(findBestMatchingCatalogProduct(catalog, formatQuickAddOptionLabel(catalog[2]))?.productId, 'p3');
            assert.equal(findBestMatchingCatalogProduct(catalog, 'panadol', ['p1'])?.productId, 'p2');
            assert.equal(findBestMatchingCatalogProduct(catalog, 'khong ton tai'), null);
        `);
    });

    test('resolves Zalo daily audit snapshot tasks by product_id and product_code fallback', () => {
        runModuleCheck(`
            import assert from 'node:assert/strict';
            import { resolveZaloAuditSnapshotProducts } from './js/features/stocktake/stocktakeModeRules.js';

            const catalog = [
                { productId: 'uuid-1', productCode: 'SP001', productName: 'Panadol Extra' },
                { productId: 'uuid-2', productCode: 'SP002', productName: 'Hapacol 250' }
            ];

            const result = resolveZaloAuditSnapshotProducts(catalog, [
                { product_id: 'uuid-1', product_code: 'SP001', product_name: 'Panadol Extra' },
                { product_id: 'old-uuid', product_code: 'sp002', product_name: 'Hapacol 250' },
                { product_id: 'uuid-1', product_code: 'SP001', product_name: 'Duplicate' },
                { product_id: 'uuid-9', product_code: 'SP999', product_name: 'Hết tồn kho' }
            ]);

            assert.deepEqual(result.matchedIds, ['uuid-1', 'uuid-2']);
            assert.equal(result.missingTasks.length, 1);
            assert.equal(result.missingTasks[0].productCode, 'SP999');
        `);
    });

    test('migration 107 secures the Zalo audit snapshot RPC to active authenticated employees only', () => {
        const sql = fs.readFileSync(
            path.join(process.cwd(), 'supabase/migrations/107_get_today_zalo_audit_snapshot_rpc.sql'),
            'utf8'
        );
        expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_zalo_inventory_audit_snapshot');
        expect(sql).toContain('SECURITY DEFINER');
        expect(sql).toContain('public.get_current_employee_profile()');
        expect(sql).toContain('FROM PUBLIC, anon');
        expect(sql).toContain('TO authenticated');
    });

    test('stocktake page and controller expose both modes and Zalo audit loader', () => {
        const html = fs.readFileSync(path.join(process.cwd(), 'pages/stocktake.html'), 'utf8');
        const controller = fs.readFileSync(
            path.join(process.cwd(), 'js/features/stocktake/stocktakeController.js'),
            'utf8'
        );
        expect(html).toContain('id="modeByProductBtn"');
        expect(html).toContain('id="modeFullBtn"');
        expect(html).toContain('id="btnLoadZaloAuditList"');
        expect(html).toContain('id="quickAddProductInput"');
        expect(controller).toContain("rpc('get_zalo_inventory_audit_snapshot'");
        expect(controller).toContain('resolveZaloAuditSnapshotProducts');
    });
});
