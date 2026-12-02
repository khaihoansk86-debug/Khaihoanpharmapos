// Disposable PostgreSQL (PGlite), no network or Supabase credentials.
// Test-only package lives under gitignored artifacts, not application dependencies.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '../../../../artifacts/reconciliation-db-check/node_modules/@electric-sql/pglite/dist/index.js';

const db = new PGlite();
const uid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sourceId = '11111111-1111-4111-8111-111111111111';
const receiptId = '22222222-2222-4222-8222-222222222222';
const eventId = '33333333-3333-4333-8333-333333333333';
const nextId = '44444444-4444-4444-8444-444444444444';
const source = { id: sourceId, order_code: 'ORDER1', tracking_code: 'SPX001', shop: 'Shop',
    marketplace_status: 'Đã hoàn tiền', shipping_status: 'Đã hủy', source_followup: 'Chưa xử lý', detected_at: null, source_updated_at: null };
const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.value;
async function role(name, fn) {
    await db.exec(`SET ROLE ${name}`);
    try { return await fn(); } finally { await db.exec('RESET ROLE'); }
}
const rejected = (sql, args = [], pattern = /permission denied|Forbidden/) => assert.rejects(db.query(sql, args), pattern);
const cooldown = () => db.exec("UPDATE ecommerce_reconciliation_sync SET last_started_at=now()-interval '3 minutes'");
try {
    await db.exec(`
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
        CREATE SCHEMA auth;
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
        CREATE TABLE employees(id uuid PRIMARY KEY, auth_user_id uuid, name text, role text, status text, permissions jsonb);
        CREATE FUNCTION public.current_employee_id() RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$ SELECT id FROM public.employees WHERE auth_user_id=auth.uid() AND status='active' LIMIT 1 $$;
        CREATE TABLE ecommerce_returns(id uuid PRIMARY KEY,return_code text,ecommerce_platform text,tracking_code text,status text,received_at timestamptz,created_by_name text,note text,cancelled_at timestamptz,cancellation_reason text);
        CREATE TABLE ecommerce_return_items(id uuid PRIMARY KEY,ecommerce_return_id uuid,product_name text,product_code text,batch_number text,unit_name text,quantity numeric);
        INSERT INTO employees VALUES('${uid}','${uid}','Hùng','staff','active','[]');
        INSERT INTO ecommerce_returns VALUES('${receiptId}','ECR1','Shopee','SPX001','completed',now(),'Hùng','Hàng đã nhận',null,null);
        INSERT INTO ecommerce_return_items VALUES('${receiptId}','${receiptId}','Thuốc mẫu','SP1','LOT1','Hộp',2);
    `);
    await db.exec(await fs.readFile('supabase/migrations/106_ecommerce_return_reconciliation.sql', 'utf8'));
    console.log('PASS: migration executes in PostgreSQL');
    const untouched = await db.query('SELECT * FROM ecommerce_returns');
    await role('anon', async () => {
        await rejected('SELECT * FROM ecommerce_return_sources');
        await rejected('SELECT get_ecommerce_reconciliation()');
        await rejected('SELECT begin_ecommerce_reconciliation_sync()');
    });
    await role('authenticated', async () => {
        await rejected('SELECT get_ecommerce_reconciliation()');
        await rejected('SELECT begin_ecommerce_reconciliation_sync()');
    });
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [uid]);
    await role('authenticated', async () => {
        assert.equal(await scalar('SELECT can_access_ecommerce_reconciliation() AS value'), true);
        const state = await scalar('SELECT get_ecommerce_reconciliation() AS value');
        assert.equal(state.sync.last_success_at, null);
        assert.equal(state.receipts.length, 1);
        await rejected('INSERT INTO ecommerce_return_sources(id) VALUES($1)', [sourceId]);
    });
    for (const update of ["role='admin',status='inactive'", "role='staff',status='active',permissions='[\"access_pos\"]'"]) {
        await db.exec(`UPDATE employees SET ${update}`);
        await role('authenticated', () => rejected('SELECT get_ecommerce_reconciliation()'));
    }
    await db.exec("UPDATE employees SET role='staff',status='active',permissions='[\"access_invoices\"]'");
    console.log('PASS: anonymous, inactive and restricted users denied; invoice staff allowed; tables cannot be written directly');

    let lease;
    await role('service_role', async () => {
        await rejected('SELECT * FROM ecommerce_return_sources');
        lease = await scalar('SELECT begin_ecommerce_reconciliation_sync() AS value');
        assert.ok(lease);
        assert.equal(await scalar('SELECT begin_ecommerce_reconciliation_sync() AS value'), null);
        await rejected('SELECT finish_ecommerce_reconciliation_sync($1,$2::jsonb,null)', [nextId, JSON.stringify([source])], /SYNC_LEASE_EXPIRED/);
        await db.query('SELECT finish_ecommerce_reconciliation_sync($1,$2::jsonb,null)', [lease, JSON.stringify([source])]);
    });
    await role('authenticated', async () => {
        const state = await scalar('SELECT get_ecommerce_reconciliation() AS value');
        assert.equal(state.sources[0].source_missing, false);
        assert.ok(state.sync.last_success_at);
        assert.equal(state.sync.running, false);
        assert.equal('lease' in state.sync, false);
    });
    await cooldown();
    await role('service_role', async () => {
        lease = await scalar('SELECT begin_ecommerce_reconciliation_sync() AS value');
        await rejected('SELECT finish_ecommerce_reconciliation_sync($1,$2::jsonb,null)', [lease, JSON.stringify([source, source])], /cannot affect row a second time/);
        await db.query('SELECT finish_ecommerce_reconciliation_sync($1,null,$2)', [lease, 'NOTION_HTTP_429']);
    });
    assert.equal(await scalar('SELECT source_missing AS value FROM ecommerce_return_sources'), false);
    assert.equal(await scalar('SELECT last_error AS value FROM ecommerce_reconciliation_sync'), 'NOTION_HTTP_429');
    await cooldown();
    await role('service_role', async () => {
        lease = await scalar('SELECT begin_ecommerce_reconciliation_sync() AS value');
        await db.query('SELECT finish_ecommerce_reconciliation_sync($1,$2::jsonb,null)', [lease, '[]']);
    });
    assert.equal(await scalar('SELECT source_missing AS value FROM ecommerce_return_sources'), true);
    console.log('PASS: lease/cooldown, stale lease, atomic failure rollback, source retention after removal');

    await role('authenticated', async () => {
        const call = (id, key, status, note, expected = null) => scalar('SELECT add_ecommerce_reconciliation_event($1,$2,$3,$4,$5) AS value', [id, key, status, note, expected]);
        const key = 'pos:' + receiptId;
        assert.equal(await call(eventId, key, 'contacted', 'Đã hỏi vận chuyển'), eventId);
        assert.equal(await call(eventId, key, 'contacted', 'Đã hỏi vận chuyển'), eventId);
        await assert.rejects(call(eventId, key, 'waiting', 'Đổi nội dung'), /EVENT_ID_CONFLICT/);
        await assert.rejects(call(nextId, key, 'waiting', 'Người khác vừa cập nhật'), /EVENT_CHANGED_REFRESH/);
        assert.equal(await call(nextId, key, 'waiting', 'Chờ phản hồi', eventId), nextId);
        const detail = await scalar('SELECT get_ecommerce_reconciliation_detail($1) AS value', ['notion:' + sourceId]);
        assert.equal(detail.events.length, 2, 'Notion case must retain earlier POS-case follow-up');
        assert.equal(detail.events[0].id, nextId);
        assert.equal(detail.latest_id, null, 'Optimistic token is scoped to the actual case being written');
        assert.equal(detail.items[0].quantity, 2);
        const earlier = await scalar('SELECT get_ecommerce_reconciliation_detail($1,$2) AS value', ['notion:' + sourceId, detail.events[0].sequence]);
        assert.equal(earlier.events.length, 1);
        const state = await scalar('SELECT get_ecommerce_reconciliation() AS value');
        assert.equal(state.events.length, 1, 'List only loads the latest event per case');
    });
    assert.equal(await scalar('SELECT count(*) AS value FROM ecommerce_reconciliation_events'), 2);
    assert.deepEqual((await db.query('SELECT * FROM ecommerce_returns')).rows, untouched.rows, 'Reconciliation cannot change receipt state');
    console.log('PASS: note idempotency, stale/concurrent update rejection, history pagination, auth-derived actor; receipts unchanged');

    const docs = await fs.readFile('docs/ECOMMERCE-RETURN-RECONCILIATION.md', 'utf8');
    const rollback = /```sql\n([\s\S]*?)```/.exec(docs)[1];
    await db.exec(rollback);
    assert.equal(await scalar("SELECT to_regclass('public.ecommerce_return_sources') AS value"), null);
    assert.equal(await scalar('SELECT count(*) AS value FROM ecommerce_returns'), 1);
    console.log('PASS: documented rollback removes only extension schema');
} finally { await db.close(); }
