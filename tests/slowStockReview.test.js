const { execFileSync } = require('child_process');

test('default analysis reports sparse demand without authorizing Min/Max writes', () => {
    execFileSync('node', ['--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        import { analyze } from './scripts/auditStockLimitsLinked.mjs';
        import { buildReview } from './scripts/slowStockReview.mjs';
        const snapshot = {
            as_of: '2026-09-08T03:00:00Z',
            products: [{id:'p', product_code:'SP1', description:'{}', created_at:'2026-05-01',
                min_stock_quantity:null, max_stock_quantity:null}],
            units: [{product_id:'p', unit_name:'Viên', conversion_rate:1, is_base_unit:true}],
            batches: [{product_id:'p', stock_quantity:1000, expiry_date:'2027-01-01'}],
            items: ['2026-06-01','2026-06-15','2026-07-01','2026-08-01'].map(created_at => ({
                product_id:'p', quantity:1, unit_name:'Viên', created_at,
                order_type:'retail', line_type:'standard'
            }))
        };
        const standard = analyze(snapshot);
        const sparse = analyze(snapshot, {includeSparse:true});
        assert.equal(standard.rows[0].eligible, false);
        assert.equal(standard.rows[0].changed, false);
        assert.equal(standard.rows[0].min, null);
        assert.equal(standard.rows[0].max, null);
        assert.equal(standard.rows[0].metrics.historyDays, 100);
        assert.equal(standard.rows[0].metrics.totalNetQuantity, 4);
        assert.equal(standard.rows[0].metrics.averageDailyDemand, 0.04);
        for (const proposal of [standard, sparse]) {
            const row = buildReview(snapshot, proposal)[0];
            assert.equal(row.group, 'slow');
            assert.equal(row.coverDays, 25000);
        }
        // Later returns reduce sparse demand even though limits are not eligible.
        snapshot.items.push({...snapshot.items[0], quantity:-2, created_at:'2026-09-01'});
        const returned = analyze(snapshot).rows[0];
        assert.equal(returned.metrics.totalNetQuantity, 2);
        assert.equal(returned.metrics.averageDailyDemand, 0.02);
        assert.equal(returned.eligible, false);
        snapshot.items.push({...snapshot.items[0], quantity:-2, created_at:'2026-09-02'});
        const zero = analyze(snapshot);
        assert.equal(zero.rows[0].metrics.averageDailyDemand, 0);
        assert.equal(buildReview(snapshot, zero)[0].coverDays, null);
    `], {cwd:process.cwd(), stdio:'pipe'});
});

test('sparse history is opt-in and no sales, unsafe units and virtual SKUs remain excluded', () => {
    execFileSync('node', ['--input-type=module','-e', `
        import assert from 'node:assert/strict';
        import { analyze } from './scripts/auditStockLimitsLinked.mjs';
        const make=()=>({as_of:'2026-09-08T03:00:00Z',products:[{id:'p',product_code:'SP1',description:'{}',min_stock_quantity:null,max_stock_quantity:null}],
            units:[{product_id:'p',unit_name:'Viên',conversion_rate:1,is_base_unit:true}],
            items:[{product_id:'p',quantity:30,unit_name:'Viên',created_at:'2026-08-10T03:00:00Z',order_type:'retail',line_type:'standard'}]});
        assert.equal(analyze(make()).rows[0].eligible,false);
        const sparse=analyze(make(),{includeSparse:true}).rows[0];
        assert.equal(sparse.min,7);assert.equal(sparse.max,30);assert.equal(sparse.confidence,'provisional');
        const recent=make();recent.items[0].created_at='2026-09-07T03:00:00Z';
        assert.equal(analyze(recent(),{includeSparse:true}).rows[0].eligible,true);
    `.replace('analyze(recent(),','analyze(recent,')], {cwd:process.cwd(),stdio:'pipe'});
});

test('slow stock classification separates old unsold stock, new, empty, dose ingredients and unreliable data', () => {
    execFileSync('node', ['--input-type=module','-e', `
        import assert from 'node:assert/strict';
        import { buildReview,renderReview } from './scripts/slowStockReview.mjs';
        const make=()=>({snapshot:{products:[{id:'p',created_at:'2026-05-19T00:00:00Z',description:'{}'}],
            items:[{created_at:'2026-05-19T00:00:00Z'}],batches:[{product_id:'p',stock_quantity:50,expiry_date:'2027-01-01'}]},
            proposal:{asOf:'2026-09-08',rows:[{id:'p',name:'Test | product',reason:'',monthly:{'2026-06':10},metrics:{firstSaleDate:'2026-06-01',lastSaleDate:'2026-06-01',netSalesDays:1,positiveSaleLines:1,averageDailyDemand:0.1}}]}});
        const group=x=>buildReview(x.snapshot,x.proposal)[0].group;
        assert.equal(group(make()),'pause');
        let s=make();s.proposal.rows[0].metrics.lastSaleDate='2026-08-01';assert.equal(group(s),'slow');
        s=make();s.snapshot.batches[0].stock_quantity=0;assert.equal(group(s),'empty');
        s=make();s.snapshot.batches[0].expiry_date='2026-08-01';assert.equal(group(s),'empty');
        s=make();s.snapshot.batches[0].stock_quantity=-1;assert.equal(group(s),'unsafe');
        s=make();s.snapshot.products[0].description='{"is_dose_cut":true}';assert.equal(group(s),'dose');
        s=make();s.snapshot.products[0].created_at='2026-09-01';s.proposal.rows[0].metrics.firstSaleDate='2026-09-02';assert.equal(group(s),'new');
        s=make();Object.assign(s.proposal.rows[0].metrics,{positiveSaleLines:0,firstSaleDate:null,lastSaleDate:null});assert.equal(group(s),'never');
        s=make();s.proposal.rows[0].reason='historical_allocation_mismatch';assert.equal(group(s),'unsafe');
        s=make();s.proposal.rows[0].reason='excluded_virtual_inactive_or_parent';assert.equal(group(s),'excluded');
        const rendered=renderReview(buildReview(make().snapshot,make().proposal),'2026-09-08');
        assert.ok(rendered.includes('Test / product'));
    `], {cwd:process.cwd(),stdio:'pipe'});
});
