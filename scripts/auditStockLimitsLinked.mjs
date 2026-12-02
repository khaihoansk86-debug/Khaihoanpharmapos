import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildStockLimitSuggestion } from '../js/features/products/productStockLimitRules.js';
import { unitIdentity } from '../js/core/unitCatalog.js';
import { isPhysicalActiveSku } from './backfillProductStockLimits.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fingerprint = "md5((to_jsonb(p)-'min_stock_quantity'-'max_stock_quantity')::text)";
const unitFingerprint = "md5(COALESCE((SELECT jsonb_agg(to_jsonb(u) ORDER BY u.id)::text FROM public.product_units u WHERE u.product_id=p.id),'[]'))";
const productQuery = `SELECT p.id,p.product_code,p.name,p.description,p.is_active,p.is_direct_sale,p.parent_id,p.created_at,
 p.min_stock_quantity,p.max_stock_quantity,jsonb_build_object('name',c.name) product_categories,
 ${fingerprint} fingerprint,${unitFingerprint} unit_fingerprint
 FROM public.products p LEFT JOIN public.categories c ON c.id=p.category_id`;

function query(sql) {
    const result = spawnSync(process.execPath, [path.join(repo, 'node_modules/supabase/dist/supabase.js'),
        'db', 'query', '--linked', sql, '--output-format', 'json', '--agent', 'no'],
    { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120000 });
    if (result.status !== 0) throw new Error(result.stderr || result.error?.message || 'Database query failed');
    const output = result.stdout.trim();
    return output ? JSON.parse(output) : [];
}

export function localDay(value) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
}

function flags(product) {
    try { return JSON.parse(product.description || '{}') || {}; } catch { return {}; }
}

export function analyze(snapshot, { includeSparse = false } = {}) {
    const parents = new Set(snapshot.products.map(p => p.parent_id).filter(Boolean));
    const asOf = localDay(snapshot.as_of);
    const rows = snapshot.products.map(product => {
        const units = snapshot.units.filter(u => u.product_id === product.id);
        const rates = new Map();
        const issues = new Set();
        for (const unit of units) {
            const key = unitIdentity(unit.unit_name);
            const rate = Number(unit.conversion_rate);
            if (!key || !(rate > 0)) issues.add('invalid_unit');
            if (rates.has(key) && rates.get(key) !== rate) issues.add('conflicting_units');
            rates.set(key, rate);
        }
        const base = units.filter(u => u.is_base_unit);
        if (base.length !== 1 || Number(base[0]?.conversion_rate) !== 1) issues.add('invalid_base_unit');
        const virtual = !isPhysicalActiveSku(product) || flags(product).isCombo === true || parents.has(product.id);
        const items = snapshot.items.filter(i => i.product_id === product.id && i.line_type !== 'combo_parent');
        const monthly = {};
        const daily = new Map();
        const history = items.map(item => {
            const rate = rates.get(unitIdentity(item.unit_name));
            if (!(rate > 0)) issues.add('unknown_historical_unit');
            const quantity = Number(item.quantity) * (rate || 0);
            const allocations = item.batch_allocations;
            if (Array.isArray(allocations) && allocations.length) {
                const allocated = allocations.reduce((sum, a) => sum + Math.abs(Number(a.quantity_base)), 0);
                if (!Number.isFinite(allocated) || Math.abs(allocated - Math.abs(quantity)) > 0.000001) {
                    issues.add('historical_allocation_mismatch');
                }
            }
            const day = localDay(item.created_at);
            daily.set(day, (daily.get(day) || 0) + quantity);
            monthly[day.slice(0, 7)] = (monthly[day.slice(0, 7)] || 0) + quantity;
            return { quantity, conversion_rate: 1, created_at: day, status: 'completed', order_type: item.order_type };
        });
        const suggestion = buildStockLimitSuggestion(history, { asOfDate: asOf,
            ...(includeSparse ? { rules: { minimumHistoryDays: 1, minimumSalesDays: 1, minimumPositiveSaleLines: 1 } } : {}) });
        const netSalesDays = [...daily.values()].filter(q => q > 0).length;
        const requiredSalesDays = includeSparse ? 1 : 10;
        const eligible = !virtual && issues.size === 0 && suggestion.eligible && netSalesDays >= requiredSalesDays;
        const min = eligible ? suggestion.minStockQuantity : null;
        const max = eligible ? suggestion.maxStockQuantity : null;
        return { id: product.id, code: product.product_code, name: product.name, unit: base[0]?.unit_name || '',
            old_min: product.min_stock_quantity, old_max: product.max_stock_quantity,
            min, max, eligible, changed: eligible && (product.min_stock_quantity !== min || product.max_stock_quantity !== max),
            confidence: suggestion.metrics.historyDays >= 30 && netSalesDays >= 10 && suggestion.metrics.positiveSaleLines >= 10 ? 'standard' : 'provisional',
            reason: virtual ? 'excluded_virtual_inactive_or_parent' : issues.size ? [...issues].join(',')
                : netSalesDays < requiredSalesDays ? `fewer_than_${requiredSalesDays}_net_sales_days` : suggestion.reason,
            metrics: { ...suggestion.metrics, netSalesDays }, monthly,
            fingerprint: product.fingerprint, unit_fingerprint: product.unit_fingerprint };
    });
    return { asOf, policy: includeSparse ? 'include-sparse-user-authorized' : 'standard', rows, summary: {
        products: rows.length, eligible: rows.filter(r => r.eligible).length,
        changed: rows.filter(r => r.changed).length,
        newlyConfigured: rows.filter(r => r.changed && r.old_min === null && r.old_max === null).length,
        skipped: rows.filter(r => !r.eligible).reduce((a, r) => { a[r.reason] = (a[r.reason] || 0) + 1; return a; }, {})
    } };
}

export function buildWriteSql(rows, rollback = false) {
    const targets = rows.filter(r => r.changed);
    if (!targets.length) throw new Error('No changes to apply');
    // Payload contains typed numbers, UUIDs and hashes only; no user-entered text in SQL.
    const payload = targets.map(({ id, old_min, old_max, min, max, fingerprint, unit_fingerprint }) => {
        if (!/^[0-9a-f-]{36}$/.test(id) || !/^[0-9a-f]{32}$/.test(fingerprint) || !/^[0-9a-f]{32}$/.test(unit_fingerprint)) throw new Error('Invalid identity');
        if (![old_min, old_max, min, max].every(n => n === null || typeof n === 'number' && Number.isFinite(n)) || !(min >= 1 && max >= min)) throw new Error('Invalid limits');
        return { id, old_min, old_max, min, max, fingerprint, unit_fingerprint };
    });
    return `BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TEMP TABLE stock_limit_targets ON COMMIT DROP AS
 SELECT * FROM jsonb_to_recordset($limits$${JSON.stringify(payload)}$limits$::jsonb)
 AS x(id uuid,old_min numeric,old_max numeric,min numeric,max numeric,fingerprint text,unit_fingerprint text);
DO $audit$
DECLARE updated_count integer;
BEGIN
 PERFORM p.id FROM public.products p JOIN stock_limit_targets t ON t.id=p.id ORDER BY p.id FOR UPDATE OF p;
 IF (SELECT count(*) FROM public.products p JOIN stock_limit_targets t ON t.id=p.id
 WHERE p.min_stock_quantity IS NOT DISTINCT FROM t.old_min AND p.max_stock_quantity IS NOT DISTINCT FROM t.old_max
 AND ${fingerprint}=t.fingerprint AND ${unitFingerprint}=t.unit_fingerprint) <> ${targets.length}
 THEN RAISE EXCEPTION 'STALE_STOCK_LIMIT_PREVIEW: nothing updated'; END IF;
 UPDATE public.products p SET min_stock_quantity=t.min,max_stock_quantity=t.max FROM stock_limit_targets t WHERE t.id=p.id;
 GET DIAGNOSTICS updated_count=ROW_COUNT;
 IF updated_count <> ${targets.length} THEN RAISE EXCEPTION 'STOCK_LIMIT_COUNT_MISMATCH'; END IF;
 IF EXISTS(SELECT 1 FROM public.products p JOIN stock_limit_targets t ON t.id=p.id
 WHERE p.min_stock_quantity IS DISTINCT FROM t.min OR p.max_stock_quantity IS DISTINCT FROM t.max
 OR ${fingerprint}<>t.fingerprint) THEN RAISE EXCEPTION 'STOCK_LIMIT_VERIFICATION_FAILED'; END IF;
END $audit$;
${rollback ? 'ROLLBACK' : 'COMMIT'};`;
}

function save(file, value) {
    writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2), { flag: 'wx' });
}

const sqlHash = sql => createHash('sha256').update(sql).digest('hex');

export function assertSuccessfulRehearsal(result, rows) {
    if (result?.status !== 0 || result.sqlHash !== sqlHash(buildWriteSql(rows, true))) {
        throw new Error('A successful rehearsal of this exact proposal is required');
    }
}

function csvCell(value) {
    const text = String(value ?? '');
    return '"' + (/^[=+@-]/.test(text) ? "'" + text : text).replaceAll('"', '""') + '"';
}

function main() {
    const [mode, outputDirectory] = process.argv.slice(2);
    if (!['preview', 'rehearse', 'conflict-test', 'apply', 'verify'].includes(mode) || !outputDirectory || !path.isAbsolute(outputDirectory)) {
        throw new Error('Usage: node scripts/auditStockLimitsLinked.mjs preview|rehearse|conflict-test|apply|verify ABSOLUTE_REPORT_DIRECTORY');
    }
    if (mode === 'preview') {
        mkdirSync(outputDirectory, { recursive: false });
        const snapshot = query(`SELECT jsonb_build_object('as_of',now(),
            'products',(SELECT jsonb_agg(p ORDER BY p.id) FROM (${productQuery})p),
            'units',(SELECT jsonb_agg(u ORDER BY u.id) FROM (SELECT id,product_id,unit_name,conversion_rate,is_base_unit FROM public.product_units)u),
            'batches',(SELECT jsonb_agg(b ORDER BY b.id) FROM (SELECT id,product_id,stock_quantity,expiry_date FROM public.product_batches)b),
            'items',(SELECT jsonb_agg(i ORDER BY i.created_at,i.id) FROM
                (SELECT oi.id,oi.product_id,oi.quantity,oi.unit_name,oi.line_type,oi.batch_allocations,o.created_at,o.order_type
                FROM public.order_items oi JOIN public.orders o ON o.id=oi.order_id
                WHERE lower(o.status)='completed' AND lower(o.order_type) IN ('retail','ecommerce') AND o.created_at<=now())i)) snapshot`)[0].snapshot;
        const report = analyze(snapshot, { includeSparse: process.argv.includes('--include-sparse') });
        save(path.join(outputDirectory, 'before.json'), snapshot);
        save(path.join(outputDirectory, 'proposal.json'), report);
        const columns = ['code','name','unit','old_min','old_max','min','max','eligible','changed','confidence','reason'];
        save(path.join(outputDirectory, 'dinh-muc-tung-sku.csv'), '\uFEFF' + [columns.join(','), ...report.rows.map(r => columns.map(c => csvCell(r[c])).join(','))].join('\r\n'));
        save(path.join(outputDirectory, 'apply.sql'), buildWriteSql(report.rows));
        console.log(JSON.stringify({ asOf: report.asOf, ...report.summary }, null, 2));
        return;
    }
    const report = JSON.parse(readFileSync(path.join(outputDirectory, 'proposal.json'), 'utf8'));
    if (mode === 'rehearse' || mode === 'conflict-test' || mode === 'apply') {
        const resultFile = path.join(outputDirectory, `${mode}-result.json`);
        if (existsSync(resultFile)) throw new Error('Attempt already recorded; verify before retrying with a fresh preview');
        if (mode === 'apply') {
            const rehearsalFile = path.join(outputDirectory, 'rehearse-result.json');
            if (!existsSync(rehearsalFile)) throw new Error('Rehearse first');
            assertSuccessfulRehearsal(JSON.parse(readFileSync(rehearsalFile, 'utf8')), report.rows);
        }
        // Use --file to avoid Windows command-line length limits.
        const sqlFile = path.join(outputDirectory, `${mode}.sql`);
        if (mode === 'rehearse') save(sqlFile, buildWriteSql(report.rows, true));
        else if (mode === 'conflict-test') save(sqlFile, buildWriteSql(report.rows.map(r => ({ ...r, fingerprint: '0'.repeat(32) })), true));
        else if (readFileSync(sqlFile, 'utf8') !== buildWriteSql(report.rows)) throw new Error('SQL differs from proposal');
        const result = spawnSync(process.execPath, [path.join(repo,'node_modules/supabase/dist/supabase.js'),
            'db','query','--linked','--file',sqlFile,'--output-format','json','--agent','no'],
        { cwd: repo, encoding:'utf8', maxBuffer: 8*1024*1024, timeout:120000 });
        save(resultFile, { status: result.status, stdout: result.stdout, stderr: result.stderr,
            sqlHash: sqlHash(readFileSync(sqlFile, 'utf8')) });
        if (mode === 'conflict-test') {
            if (result.status === 0 || !String(result.stderr + result.stdout).includes('STALE_STOCK_LIMIT_PREVIEW')) throw new Error('Expected stale-preview rejection');
        } else if (result.status !== 0) throw new Error(result.stderr || 'Unknown transaction outcome: run verify before any retry');
    }
    const actual = query(`SELECT jsonb_agg(p ORDER BY p.id) products FROM (${productQuery})p`)[0].products;
    const actualById = new Map(actual.map(p => [p.id, p]));
    const expectNew = !['rehearse', 'conflict-test'].includes(mode);
    const mismatches = report.rows.filter(row => {
        const p = actualById.get(row.id);
        return !p || p.min_stock_quantity !== (expectNew && row.changed ? row.min : row.old_min)
            || p.max_stock_quantity !== (expectNew && row.changed ? row.max : row.old_max);
    }).map(r => r.code);
    const result = { mode, verifiedAt: new Date().toISOString(), targetCount: report.summary.changed,
        checkedProducts: report.rows.length, mismatches };
    save(path.join(outputDirectory, `${mode}-verification-${Date.now()}.json`), result);
    console.log(JSON.stringify(result, null, 2));
    if (mismatches.length) throw new Error('Read-back mismatch');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
