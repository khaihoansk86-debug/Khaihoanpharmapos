// Real browser controls + isolated Supabase/Notion fixtures. No production requests.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const repo = process.cwd();
const out = path.resolve(repo, '../../artifacts/ecommerce-reconciliation');
fs.mkdirSync(out, { recursive: true });
const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.resolve(repo, '.' + pathname);
    if (!file.startsWith(repo + path.sep)) { res.writeHead(403).end(); return; }
    try {
        res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
        res.end(fs.readFileSync(file));
    } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const sourceId = '11111111-1111-4111-8111-111111111111';
const receiptId = '22222222-2222-4222-8222-222222222222';
const fixture = {
    sync: { last_success_at: new Date().toISOString(), last_error: null },
    sources: [{ id: sourceId, tracking_code: 'SPX001', order_code: 'ORDER001', shop: 'Shop chính', marketplace_status: 'Đã hoàn tiền',
        shipping_status: 'Đã giao', source_followup: 'Chưa xử lý', detected_at: '2026-10-14T00:00:00Z' }],
    receipts: [], events: []
};
let browser;
try {
    browser = await puppeteer.launch({ headless: true });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', err => { errors.push(err.message); console.error('Browser error:', err.message); });
    page.on('console', msg => { if (msg.type() === 'error') console.error('Browser console:', msg.text()); });
    await page.setRequestInterception(true);
    page.on('request', req => {
        const url = req.url();
        if (url === base + '/js/core/supabase.js') return req.respond({ contentType: 'application/javascript', body: `
            export const SUPABASE_URL='fixture', SUPABASE_ANON_KEY='fixture';
            export const supabaseClient={auth:{getSession:async()=>({data:{session:{access_token:'fixture'}}})},
                rpc:(name,args)=>{const invoke=async()=>{window.__calls.push({name,args});
                    if(name==='get_ecommerce_reconciliation'){if(window.__offline)return {error:{code:'network'}};return {data:structuredClone(window.__snapshot)};}
                    if(name==='get_ecommerce_reconciliation_detail')return {data:{latest_id:window.__events.filter(e=>e.case_key===args.p_case_key).at(-1)?.id||null,events:window.__events.filter(e=>e.case_key===args.p_case_key).reverse(),items:window.__items}};
                    if(name==='add_ecommerce_reconciliation_event'){
                        if(!window.__events.some(e=>e.id===args.p_id))window.__events.push({id:args.p_id,sequence:window.__events.length+1,case_key:args.p_case_key,status:args.p_status,note:args.p_note,actor_name:'Nhân viên thử',created_at:new Date().toISOString()});
                        window.__snapshot.events=[...window.__events];
                        if(window.__loseSaveResponse){window.__loseSaveResponse=false;return {error:{code:'network'}};}
                        return {data:args.p_id};
                    }
                    throw Error('Unexpected RPC: '+name);
                };const promise=invoke();promise.abortSignal=()=>promise;return promise;
                },from:()=>{const q=new Proxy({}, {get:(_,key)=>key==='then'?(resolve)=>resolve({data:[],error:null}):()=>q});return q;}};
        ` });
        if (url === base + '/js/components/layout.js') return req.respond({ contentType: 'application/javascript', body: 'export async function initLayout(){return true;}' });
        if (url === base + '/api/ecommerce-return-sync') return req.respond({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Fixture: Notion đang mất kết nối.' }) });
        // Public styling only; all database and external app traffic is blocked.
        if (!url.startsWith(base) && !/^https:\/\/(cdn.tailwindcss.com|fonts.googleapis.com|fonts.gstatic.com|cdnjs.cloudflare.com)\//.test(url)) return req.abort();
        return req.continue();
    });
    await page.evaluateOnNewDocument(f => { window.__snapshot = f; window.__calls = []; window.__events = []; window.__items = []; }, fixture);
    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto(base + '/pages/invoices.html', { waitUntil: 'domcontentloaded' });
    console.log('Loaded invoices page');
    // Hidden utility fallback also makes tests independent of public CDN availability.
    await page.addStyleTag({ content: '.hidden{display:none!important}' });
    await page.click('#tabEcommerce');
    await page.click('#btnEcommerceReconciliation');
    await page.waitForFunction(() => document.querySelector('[data-recon-message]').textContent.includes('Đã tải'));
    console.log('Loaded reconciliation tab');
    assert.match(await page.$eval('[data-recon-rows]', el => el.textContent), /SPX001/);
    assert.equal(await page.$eval('#invoiceFilterSidebar', el => el.classList.contains('hidden')), true);
    assert.equal(await page.$eval('#btnCreateEcommerceReturn', el => el.classList.contains('hidden')), true);
    await page.click('[data-recon-case]');
    await page.waitForFunction(() => !document.querySelector('[data-recon-form] button').disabled);
    assert.equal(await page.$eval('dialog', el => el.open), true);
    assert.match(await page.$eval('[data-recon-detail]', el => el.textContent), /không phải xác nhận shop nhận hoàn/);
    await page.type('[name=note]', 'Đã gọi vận chuyển kiểm tra kiện.');
    await page.select('[name=status]', 'contacted');
    await page.evaluate(() => window.__loseSaveResponse = true);
    await page.click('[data-recon-form] button');
    await page.waitForFunction(() => document.querySelector('[data-recon-detail-message]').textContent.includes('mất mạng'));
    assert.equal(await page.$eval('[name=note]', el => el.value), 'Đã gọi vận chuyển kiểm tra kiện.');
    assert.equal(await page.$eval('[name=note]', el => el.disabled), true);
    await page.click('[data-recon-form] button');
    await page.waitForFunction(() => !document.querySelector('dialog').open);
    console.log('Verified immutable retry after lost save response');
    const saved = await page.evaluate(() => window.__calls.filter(c => c.name === 'add_ecommerce_reconciliation_event'));
    assert.equal(saved.length, 2);
    assert.deepEqual(saved[0].args, saved[1].args, 'Lost response retries keep same ID/body');
    assert.equal(await page.evaluate(() => window.__events.length), 1);
    await page.waitForFunction(() => document.querySelector('[data-recon-rows]').textContent.includes('Đã liên hệ'));

    await page.evaluate(() => window.__offline = true);
    await page.click('[data-recon=reload]');
    await page.waitForFunction(() => document.querySelector('[data-recon-message]').textContent.includes('Vẫn hiển thị'));
    assert.match(await page.$eval('[data-recon-rows]', el => el.textContent), /SPX001/);
    await page.evaluate(() => window.__offline = false);
    await page.click('[data-recon=sync]');
    await page.waitForFunction(() => document.querySelector('[data-recon-message]').textContent.includes('Notion đang mất'));
    assert.match(await page.$eval('[data-recon-rows]', el => el.textContent), /SPX001/);

    await page.evaluate((id) => {
        window.__snapshot.receipts = [{ id, ecommerce_platform: 'Shopee', tracking_code: 'SPX001', return_code: 'ECR001', status: 'completed', received_at: new Date().toISOString(), created_by_name: 'Hùng' }];
        window.__items = [{ return_id: id, product_name: '<img src=x onerror=alert(1)> Mẫu', quantity: 2, unit_name: 'Hộp', batch_number: 'LOT1' }];
    }, receiptId);
    await page.click('[data-recon=reload]');
    await page.waitForFunction(() => document.querySelector('[data-recon-rows]').textContent.includes('Không có dòng'));
    await page.click('[data-recon-filter=matched]');
    await page.click('[data-recon-case]');
    await page.waitForFunction(() => document.querySelector('[data-recon-items]')?.textContent.includes('LOT1'));
    assert.equal(await page.$$eval('[data-recon-detail] img', els => els.length), 0);
    await page.keyboard.press('Escape');
    assert.equal(await page.$eval('dialog', el => el.open), false);
    await page.screenshot({ path: path.join(out, 'desktop.png'), fullPage: true });

    await page.evaluate(() => window.__snapshot.receipts[0].status = 'cancelled');
    await page.click('[data-recon=reload]');
    await page.waitForFunction(() => document.querySelector('[data-recon-rows]').textContent.includes('Không có dòng'));
    await page.click('[data-recon-filter=missing_receipt]');
    assert.match(await page.$eval('[data-recon-rows]', el => el.textContent), /Đã hủy/);
    await page.type('[data-recon-search]', 'không tồn tại');
    assert.match(await page.$eval('[data-recon-rows]', el => el.textContent), /Không có dòng/);
    await page.$eval('[data-recon-search]', el => { el.value = ''; el.dispatchEvent(new Event('input')); });

    await page.evaluate(() => {
        const s = window.__snapshot.sources[0];
        window.__snapshot.sources.push(...Array.from({length:54}, (_,i)=>({...s,id:'fixture-'+i,tracking_code:'EXTRA'+i,order_code:'ORDER'+i})));
    });
    await page.click('[data-recon=reload]');
    await page.waitForFunction(() => document.querySelector('[data-recon-page]').textContent.includes('55 dòng'));
    assert.equal((await page.$$('[data-recon-rows] tr')).length, 50);
    await page.click('[data-recon=next]');
    assert.equal((await page.$$('[data-recon-rows] tr')).length, 5);
    await page.setViewport({ width: 390, height: 844 });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Mobile page must not overflow horizontally');
    await page.screenshot({ path: path.join(out, 'mobile-dark.png'), fullPage: true });
    await page.click('[data-recon-case]');
    await page.waitForFunction(() => !document.querySelector('[data-recon-form] button').disabled);
    assert.equal(await page.$eval('dialog', el => el.getBoundingClientRect().width <= innerWidth), true);
    assert.equal(await page.$eval('dialog', el => el.getBoundingClientRect().top), 0);
    await page.screenshot({ path: path.join(out, 'mobile-detail.png') });
    await page.keyboard.press('Escape');
    await page.click('#btnEcommerceReturns');
    assert.equal(await page.$eval('#ecommerceReconciliationWrapper', el => el.classList.contains('hidden')), true);
    assert.equal(await page.$eval('#btnCreateEcommerceReturn', el => el.classList.contains('hidden')), false);
    await page.click('#btnEcommerceReconciliation');
    await page.click('#tabInvoices');
    assert.equal(await page.$eval('#ecommerceReconciliationWrapper', el => el.classList.contains('hidden')), true);
    assert.equal(await page.$eval('[data-action=toggle-filter]', el => el.classList.contains('hidden')), false);
    await page.click('#tabEcommerce');
    assert.equal(await page.$eval('#btnEcommerceShipments', el => el.getAttribute('aria-pressed')), 'true');
    assert.equal(await page.$eval('#btnEcommerceReconciliation', el => el.getAttribute('aria-pressed')), 'false');
    assert.deepEqual(errors, []);
    console.log('PASS: real invoice navigation, filters, pagination, receipt/cancellation, escaped items, modal Escape, offline retention, immutable retry, failed sync, desktop/mobile/dark. Fixture backend only.');
} finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
}
