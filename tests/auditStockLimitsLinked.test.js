const { execFileSync } = require('child_process');

test('linked stock-limit audit handles units, returns, virtual SKUs, insufficient data and guarded writes', () => {
    execFileSync('node', ['--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        import { createHash } from 'node:crypto';
        import { analyze, buildWriteSql, localDay, assertSuccessfulRehearsal } from './scripts/auditStockLimitsLinked.mjs';
        const id = '00000000-0000-0000-0000-000000000001';
        const snapshot = () => ({ as_of: '2026-08-30T12:00:00Z', products: [{ id,
            product_code:'SP1',name:'Example',description:'{}',is_active:true,is_direct_sale:true,
            min_stock_quantity:null,max_stock_quantity:null,fingerprint:'a'.repeat(32),unit_fingerprint:'b'.repeat(32) }],
            units:[{product_id:id,unit_name:'Viên',conversion_rate:1,is_base_unit:true},
                {product_id:id,unit_name:'Vỉ',conversion_rate:10,is_base_unit:false}],
            items:Array.from({length:30},(_,i)=>({product_id:id,quantity:2,unit_name:'vĩ',line_type:'standard',
                order_type:'retail',created_at:'2026-08-'+String(i+1).padStart(2,'0')+'T10:00:00Z',
                batch_allocations:[{quantity_base:20}]})) });
        assert.equal(localDay('2026-08-01T18:00:00Z'),'2026-08-02');
        let row = analyze(snapshot()).rows[0];
        assert.equal(row.eligible,true);
        assert.equal(row.min,140); assert.equal(row.max,600);
        const returned=snapshot();
        returned.items.push({...returned.items[0],quantity:-5,batch_allocations:[{quantity_base:-50}]});
        row=analyze(returned).rows[0];
        assert.equal(row.metrics.totalNetQuantity,550); assert.equal(row.max,550);
        for (const description of ['{"is_dose_retail":true}','{"isCombo":true}']) {
            const s=snapshot();s.products[0].description=description;
            assert.equal(analyze(s).rows[0].eligible,false);
        }
        const parent=snapshot();parent.products.push({...parent.products[0],id:'child',parent_id:id});
        assert.equal(analyze(parent).rows[0].eligible,false);
        const inactive=snapshot();inactive.products[0].is_active=false;
        assert.equal(analyze(inactive).rows[0].eligible,false);
        const young=snapshot();young.items=young.items.slice(-10);
        assert.equal(analyze(young).rows[0].eligible,false);
        const sparse=snapshot();sparse.items=sparse.items.filter((_,i)=>i%4===0);
        assert.equal(analyze(sparse).rows[0].eligible,false);
        const unknown=snapshot();unknown.items[0].unit_name='Thùng';
        assert.equal(analyze(unknown).rows[0].eligible,false);
        const conflict=snapshot();conflict.units.push({...conflict.units[1],unit_name:'vĩ',conversion_rate:12});
        assert.equal(analyze(conflict).rows[0].eligible,false);
        const mismatch=snapshot();mismatch.items[0].batch_allocations[0].quantity_base=2;
        assert.equal(analyze(mismatch).rows[0].reason,'historical_allocation_mismatch');
        const combo=snapshot();combo.items.push({...combo.items[0],quantity:1000,line_type:'combo_parent'});
        assert.equal(analyze(combo).rows[0].max,600);
        const unchanged=snapshot();unchanged.products[0].min_stock_quantity=140;unchanged.products[0].max_stock_quantity=600;
        assert.equal(analyze(unchanged).rows[0].changed,false);
        row=analyze(snapshot()).rows[0];
        const sql=buildWriteSql([row]);
        assert.match(sql,/FOR UPDATE OF p/); assert.match(sql,/IS NOT DISTINCT FROM t.old_min/);
        assert.match(sql,/unit_fingerprint/); assert.match(sql,/STALE_STOCK_LIMIT_PREVIEW/);
        assert.match(sql,/COMMIT;$/); assert.match(buildWriteSql([row],true),/ROLLBACK;$/);
        assert.throws(()=>buildWriteSql([{...row,min:NaN}]));
        assert.throws(()=>buildWriteSql([{...row,id:"'; DROP TABLE products;"}]));
        const rehearsal = {status:0, sqlHash:createHash('sha256').update(buildWriteSql([row],true)).digest('hex')};
        assert.doesNotThrow(()=>assertSuccessfulRehearsal(rehearsal,[row]));
        assert.throws(()=>assertSuccessfulRehearsal({...rehearsal,status:1},[row]));
        assert.throws(()=>assertSuccessfulRehearsal({...rehearsal,status:null},[row]));
        assert.throws(()=>assertSuccessfulRehearsal({status:0},[row]));
        assert.throws(()=>assertSuccessfulRehearsal(rehearsal,[{...row,max:601}]));
    `], { cwd: process.cwd(), stdio: 'pipe' });
});
