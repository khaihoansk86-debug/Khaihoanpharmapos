const { execFileSync } = require('child_process');
const fs = require('fs');
const check = body => { execFileSync(process.execPath, ['--input-type=module', '-e', body], { cwd: process.cwd(), stdio: 'pipe' }); };

test('reconciliation handles cancellations, duplicate shops, platform isolation, missing sync, removed rows and late Notion matches', () => check(`
    import assert from 'node:assert/strict';
    import {reconcileEcommerceReturns as run, filterReconciliationRows as filter} from './js/features/pos/ecommerceReconciliationRules.js';
    const source = {id:'n1',tracking_code:'spx 01',shop:'shop',order_code:'order1'};
    const receipt = {id:'r1',tracking_code:'SPX-01',ecommerce_platform:'Shopee',status:'completed',return_code:'ECR1'};
    const state = {sources:[source],receipts:[receipt],sync:{last_success_at:'2026-10-17T00:00:00Z'}};
    const before = structuredClone(state);
    assert.equal(run(state)[0].status,'matched');
    assert.deepEqual(state,before);
    assert.equal(run({...state,receipts:[{...receipt,status:'cancelled'}]})[0].status,'missing_receipt');
    assert.equal(run({...state,receipts:[{...receipt,ecommerce_platform:'Lazada'}]})[0].status,'missing_receipt');
    assert.deepEqual(run({...state,sources:[source,{...source,id:'n2',shop:'other'}]}).map(r=>r.status),['review','review']);
    assert.equal(run({...state,receipts:[receipt,{...receipt,id:'r2'}]})[0].status,'review');
    assert.equal(run({...state,sources:[{...source,source_missing:true}]} )[0].status,'review');
    assert.equal(run({sources:[{...source,tracking_code:''}]} )[0].status,'review');
    assert.equal(run({sources:[{...source,marketplace_status:'Yêu cầu bị huỷ'}]} )[0].status,'review');
    assert.equal(run({sources:[{...source,marketplace_status:'Đã hoàn tiền cho Người mua'}]} )[0].status,'missing_receipt');
    assert.equal(run({...state,sources:[]})[0].status,'missing_source');
    assert.equal(run({receipts:[receipt]})[0].status,'review');
    assert.equal(run({receipts:[{...receipt,status:'cancelled'}]}).length,0);
    const note={id:'event',sequence:1,case_key:'pos:r1',status:'contacted'};
    assert.equal(run({...state,events:[note]})[0].followup.id,'event');
    assert.equal(filter(run(state)).length,0);
    assert.equal(filter(run(state),{status:'',search:' ecr1 ',shop:'shop'}).length,1);
    assert.equal(filter(run(state),{status:'',search:'other'}).length,0);
`));

const notionSetup = `
    import assert from 'node:assert/strict';
    import {parseNotionReturn,readNotionReturns,syncNotionReturns} from './server/notionReturnSync.js';
    const types={'Mã đơn hàng':'title','Mã vận đơn':'rich_text','Profile':'rich_text','Trạng thái Shopee':'rich_text',
        'Vận chuyển chiều giao hàng':'rich_text','Xử lý':'select','Phát hiện lúc':'date','Cập nhật lúc':'date'};
    const properties=Object.fromEntries(Object.entries(types).map(([k,type])=>[k,{type,[type]:type==='select'?null:type==='date'?null:[{plain_text:k}]}]));
    const page={id:'11111111-1111-4111-8111-111111111111',properties};
    const schema={properties};
    const ok=data=>({ok:true,json:async()=>data});
`;
test('Notion parser validates schema and scans all pages without exposing a partial result', () => check(notionSetup + `
    assert.equal(parseNotionReturn(page).tracking_code,'Mã vận đơn');
    assert.equal(parseNotionReturn(page).detected_at,null);
    assert.throws(()=>parseNotionReturn({...page,properties:{}}),/SCHEMA/);
    let calls=[];
    const responses=[schema,{results:[page],has_more:true,next_cursor:'next'},{results:[{...page,id:'22222222-2222-4222-8222-222222222222'}],has_more:false}];
    const result=await readNotionReturns({token:'fixture',fetchImpl:async(url,opts)=>{calls.push({url,opts});return ok(responses.shift())}});
    assert.equal(result.length,2);
    assert.equal(JSON.parse(calls[2].opts.body).start_cursor,'next');
    assert.equal(calls.every(c=>c.url.startsWith('https://api.notion.com/v1/data_sources/')),true);
    assert.equal(calls[1].opts.method,'POST'); // query, not Notion update
    assert.equal(calls[0].opts.headers['Notion-Version'],'2025-09-03');
    let n=0;
    await assert.rejects(readNotionReturns({token:'fixture',fetchImpl:async()=>++n===1?ok(schema):ok({results:[page],has_more:true,next_cursor:'same'})}),/DUPLICATE|CURSOR/);
    n=0;
    await assert.rejects(readNotionReturns({token:'fixture',fetchImpl:async()=>++n===1?ok(schema):{ok:false,status:429}}),/RATE_LIMITED/);
    n=0;
    const recovered=await readNotionReturns({token:'fixture',fetchImpl:async()=>{
        n++;return n===1?ok(schema):n===2?{ok:false,status:429,headers:{get:()=> '0'}}:ok({results:[page],has_more:false});
    }});
    assert.equal(recovered.length,1);assert.equal(n,3);
    await assert.rejects(readNotionReturns({token:'fixture',fetchImpl:async()=>ok({properties:{}})}),/SCHEMA/);
`));

test('sync lease prevents concurrent sync; mid-scan failures preserve the last snapshot', () => check(notionSetup + `
    let calls=[],fetches=0;
    const rpc=async(name,args)=>{calls.push({name,args});return {data:name.startsWith('begin')?'lease':null,error:null}};
    const fetchImpl=async()=>{fetches++;if(fetches===1)return ok(schema);if(fetches===2)return ok({results:[page],has_more:true,next_cursor:'next'});throw Error('secret upstream body');};
    await assert.rejects(syncNotionReturns({rpc},{token:'fixture',fetchImpl}),/SYNC_FAILED/);
    assert.equal(calls.length,2);
    assert.equal(calls[1].args.p_rows,null);
    assert.equal(calls[1].args.p_error,'SYNC_FAILED');
    let touched=false;
    assert.deepEqual(await syncNotionReturns({rpc:async()=>({data:null})},{token:'fixture',fetchImpl:()=>{touched=true}}),{busy:true});
    assert.equal(touched,false);
    calls=[];fetches=0;
    const result=await syncNotionReturns({rpc},{token:'fixture',fetchImpl:async()=>ok(++fetches===1?schema:{results:[page],has_more:false})});
    assert.equal(result.count,1);assert.equal(calls[1].args.p_rows.length,1);assert.equal(calls[1].args.p_error,null);
`));

test('sync API enforces verified active employee access and separate cron authentication', () => check(`
    import assert from 'node:assert/strict';
    import {createReconciliationSyncHandler,canReadReconciliation,isCronToken} from './api/ecommerce-return-sync.js';
    assert.equal(canReadReconciliation({status:'inactive',role:'admin'}),false);
    assert.equal(canReadReconciliation({status:'active',role:'staff',permissions:[]}),true);
    assert.equal(canReadReconciliation({status:'active',role:'staff',permissions:['access_pos']}),false);
    assert.equal(isCronToken('abc',''),false);assert.equal(isCronToken('abc','abc'),true);
    let synced=0,userOK=true,profile={status:'active',role:'staff',permissions:['access_invoices']};
    const client={auth:{getUser:async()=>({data:userOK?{user:{id:'u1'}}:{},error:null})},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:profile})})})})};
    const handler=createReconciliationSyncHandler({createClient:()=>client,sync:async()=>{synced++;return {busy:false,count:2}},env:{NOTION_RETURN_TOKEN:'fixture',CRON_SECRET:'cron-fixture'}});
    async function call(method,token){let status,body;await handler({method,headers:token?{authorization:'Bearer '+token}:{}},{setHeader(){},status(n){status=n;return this},json(b){body=b}});return {status,body}}
    assert.equal((await call('POST')).status,401);
    userOK=false;assert.equal((await call('POST','fake')).status,401);
    userOK=true;profile.status='inactive';assert.equal((await call('POST','fake')).status,403);
    profile.status='active';assert.equal((await call('GET','fake')).status,401);assert.equal(synced,0);
    assert.equal((await call('POST','fake')).status,200);
    assert.equal((await call('GET','cron-fixture')).status,200);assert.equal(synced,2);
    assert.equal((await call('DELETE','fake')).status,405);
`));

test('updateNotionReturnFollowup updates Notion Xử lý select and Supabase cache', () => check(`
    import assert from 'node:assert/strict';
    import { updateNotionReturnFollowup } from './server/notionReturnSync.js';
    import { createReconciliationSyncHandler } from './api/ecommerce-return-sync.js';

    const patches = [];
    const dbUpdates = [];
    const client = {
        auth: { getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) },
        from: (table) => table === 'employees'
            ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { status: 'active', role: 'staff', permissions: ['access_invoices'] } }) }) }) }
            : { update: (payload) => ({ eq: async (col, val) => { dbUpdates.push({ table, payload, col, val }); return { error: null }; } }) }
    };

    const res1 = await updateNotionReturnFollowup(client, {
        token: 'notion-fixture',
        pageId: '42c70655-a9aa-81fc-a8c2-c307e4b62b0c',
        followupLabel: 'Đã nhận lại hàng',
        fetchImpl: async (url, opts) => {
            patches.push({ url, opts });
            return { ok: true, json: async () => ({}) };
        }
    });
    assert.equal(res1.ok, true);
    assert.equal(patches[0].opts.method, 'PATCH');
    assert.equal(JSON.parse(patches[0].opts.body).properties['Xử lý'].select.name, 'Đã nhận lại hàng');
    assert.equal(dbUpdates[0].payload.source_followup, 'Đã nhận lại hàng');

    let calledUpdate = null;
    const handler = createReconciliationSyncHandler({
        createClient: () => client,
        updateFollowup: async (_c, args) => { calledUpdate = args; return { ok: true, ...args }; },
        env: { NOTION_RETURN_TOKEN: 'notion-fixture', CRON_SECRET: 'cron' }
    });
    let status, body;
    await handler({
        method: 'POST',
        headers: { authorization: 'Bearer fake' },
        body: { action: 'update_followup', pageId: '42c70655-a9aa-81fc-a8c2-c307e4b62b0c', followupLabel: 'Đã nhận lại hàng' }
    }, { setHeader(){}, status(n){ status = n; return this; }, json(b){ body = b; } });
    assert.equal(status, 200);
    assert.equal(calledUpdate.followupLabel, 'Đã nhận lại hàng');
    assert.equal(body.ok, true);
`));

test('migration isolates permissions, retains removed rows, uses atomic lease and idempotent concurrent notes without touching stock', () => {
    const sql = fs.readFileSync('supabase/migrations/106_ecommerce_return_reconciliation.sql', 'utf8');
    expect(sql).not.toMatch(/(?:UPDATE|INSERT INTO|DELETE FROM|ALTER TABLE)\s+public\.(?:orders|order_items|ecommerce_returns|ecommerce_return_items|product_batches|inventory_movements)\b/i);
    expect(sql.match(/ENABLE ROW LEVEL SECURITY/g)).toHaveLength(3);
    expect(sql).toContain('lease=p_lease AND lease_until>now() FOR UPDATE');
    expect(sql).toContain('source_missing=true');
    expect(sql).toContain('v_latest IS DISTINCT FROM p_expected_id');
    expect(sql).toContain('v_existing.actor_id<>v_employee.id');
    expect(sql).toContain('pg_advisory_xact_lock');
    expect(sql).toContain('TO service_role;');
    expect(sql).toContain('can_access_ecommerce_reconciliation() IS NOT TRUE');
});

test('reconciliation UI parses Shopee order dates and renders date/shipping/1-click tick received', () => check(`
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import {
        filterReconciliationRows,
        isEcommerceReturnReceived,
        reconcileEcommerceReturns
    } from './js/features/pos/ecommerceReconciliationRules.js';
    import { parseShopeeOrderDate } from './js/features/pos/ecommerceReconciliationUI.js';

    assert.equal(parseShopeeOrderDate('261202SFG9B9F4'), '02/12/2026');
    assert.equal(parseShopeeOrderDate('2610314FUR0NXN'), '31/10/2026');
    assert.equal(parseShopeeOrderDate('INVALID'), null);

    const pendingSource = { id: 'n1', tracking_code: 'SPX01', shop: 'shop', order_code: '261202SFG9B9F4', shipping_status: 'Đã hủy', marketplace_status: '-' };
    const tickedSource = { id: 'n2', tracking_code: 'SPX02', shop: 'shop', order_code: '2611221GEKWKQ7', shipping_status: 'Giao hàng không thành công', marketplace_status: 'Người mua đang trả hàng' };
    const customerReturnSource = { id: 'n3', tracking_code: 'SPX03', shop: 'shop', order_code: '261106K11E8D0J', shipping_status: 'Đã giao', marketplace_status: 'Người mua đang trả hàng' };
    const notionDoneSource = { id: 'n4', tracking_code: 'SPX04', shop: 'shop', order_code: '2611137DAK03W9', shipping_status: 'Đã giao', source_followup: 'Đã nhận lại hàng' };
    const oldPosOnlyReceipt = { id: 'r-old', tracking_code: 'SPXOLD', ecommerce_platform: 'Shopee', status: 'completed', return_code: 'ECR-OLD' };
    const tickedEvent = { id: 'ev1', sequence: 1, case_key: 'notion:n2', status: 'resolved', actor_name: 'Hùng', created_at: '2026-12-08T03:00:00Z' };
    const rows = reconcileEcommerceReturns({
        sources: [pendingSource, tickedSource, customerReturnSource, notionDoneSource],
        receipts: [oldPosOnlyReceipt],
        events: [tickedEvent],
        sync: { last_success_at: '2026-12-08T03:00:00Z' }
    });

    const {
        classifyEcommerceReturnCategory,
        getReconciliationRowMonthKey,
        vietnamMonthKey
    } = await import('./js/features/pos/ecommerceReconciliationRules.js');
    assert.equal(classifyEcommerceReturnCategory(rows[0]).key, 'cancelled');
    assert.equal(classifyEcommerceReturnCategory(rows[1]).key, 'failed_delivery');
    assert.equal(classifyEcommerceReturnCategory(rows[2]).key, 'customer_return');

    assert.equal(vietnamMonthKey(new Date('2026-12-08T03:00:00Z')), '2026-12');
    assert.equal(getReconciliationRowMonthKey({ source: { order_code: '261202SFG9B9F4', detected_at: '2026-12-04T09:03:00Z' } }), '2026-12');
    assert.equal(getReconciliationRowMonthKey({ source: { order_code: '2611221GEKWKQ7', detected_at: '2026-11-30T05:11:00Z' } }), '2026-11');
    assert.deepEqual(filterReconciliationRows([
        { source: { order_code: '261202SFG9B9F4', detected_at: '2026-12-04T09:03:00Z', shipping_status: 'Đã hủy' }, tracking_code: 'SPX12', receipts: [], status: 'missing_receipt' },
        { source: { order_code: '2611221GEKWKQ7', detected_at: '2026-11-30T05:11:00Z', shipping_status: 'Đã hủy' }, tracking_code: 'SPX11', receipts: [], status: 'missing_receipt' }
    ], { status: 'pending_receive', month: '2026-12' }).map(r => r.tracking_code), ['SPX12']);

    assert.equal(isEcommerceReturnReceived(rows[0]), false);
    assert.equal(isEcommerceReturnReceived(rows[1]), true);
    assert.equal(isEcommerceReturnReceived(rows[3]), true); // Marked "Đã nhận lại hàng" on Notion
    assert.equal(isEcommerceReturnReceived(rows[4]), true); // Old POS receipt does not pollute Chờ nhận hoàn
    assert.deepEqual(filterReconciliationRows(rows, { status: 'pending_receive' }).map(r => r.tracking_code), ['SPX01', 'SPX03']);
    assert.deepEqual(filterReconciliationRows(rows, { status: 'pending_receive', category: 'customer_return' }).map(r => r.tracking_code), ['SPX03']);
    assert.deepEqual(filterReconciliationRows(rows, { status: 'received' }).map(r => r.tracking_code), ['SPX02', 'SPX04', 'SPXOLD']);

    const uiSrc = fs.readFileSync('./js/features/pos/ecommerceReconciliationUI.js', 'utf8');
    assert.equal(uiSrc.includes('Ngày đặt / Phát hiện'), true);
    assert.equal(uiSrc.includes('Phân loại & Trạng thái sàn'), true);
    assert.equal(uiSrc.includes('data-recon-mark-received'), true);
    assert.equal(uiSrc.includes('data-recon-unmark-received'), true);
    assert.equal(uiSrc.includes('data-recon-cat-filter'), true);
    assert.equal(uiSrc.includes('data-recon-month'), true);

    const invoicesHtml = fs.readFileSync('./pages/invoices.html', 'utf8');
    assert.equal(invoicesHtml.includes('id="btnEcommerceReconciliation"'), false);
    assert.match(invoicesHtml, /id="btnCreateEcommerceReturn"[^>]*class="hidden/);
`));
