import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { localDay } from './auditStockLimitsLinked.mjs';

const elapsed = (a, b) => Math.floor((Date.parse(b) - Date.parse(a)) / 86400000);
const flag = p => { try { return JSON.parse(p.description || '{}') || {}; } catch { return {}; } };
export const GROUPS = {
    pause: 'Ưu tiên cân nhắc tạm không nhập',
    slow: 'Bán chậm, tồn nhiều: hạn chế nhập thêm',
    never: 'Chưa có bán, còn tồn: cần kiểm tra nhu cầu',
    empty: 'Hết hàng/không còn hàng còn hạn: chưa kết luận khó bán',
    new: 'Hàng mới: tiếp tục theo dõi',
    dose: 'Thuốc thành phần liều: cần đối chiếu cả xuất sử dụng',
    occasional: 'Bán thưa: ưu tiên nhập theo đơn khách',
    normal: 'Chưa có căn cứ đề nghị loại khỏi nhập hàng',
    unsafe: 'Dữ liệu chưa khớp: cần đối chiếu',
    excluded: 'Ngoài phạm vi hàng vật lý đang kinh doanh'
};

export function buildReview(snapshot, proposal) {
    const asOf = proposal.asOf;
    const globalStart = snapshot.items.map(i => localDay(i.created_at)).sort()[0] || asOf;
    return proposal.rows.map(row => {
        const product = snapshot.products.find(p => p.id === row.id);
        const batches = (snapshot.batches || []).filter(b => b.product_id === row.id);
        const stock = batches.reduce((a, b) => a + Number(b.stock_quantity || 0), 0);
        const usableStock = batches.filter(b => !b.expiry_date || b.expiry_date >= asOf)
            .reduce((a, b) => a + Math.max(0, Number(b.stock_quantity || 0)), 0);
        const productStart = product.created_at ? localDay(product.created_at) : asOf;
        const knownStart = [productStart, row.metrics.firstSaleDate].filter(Boolean).sort()[0];
        const observedDays = elapsed(knownStart > globalStart ? knownStart : globalStart, asOf) + 1;
        const sinceLast = row.metrics.lastSaleDate ? elapsed(row.metrics.lastSaleDate, asOf) : null;
        const totalNet = Object.values(row.monthly).reduce((a, b) => a + b, 0);
        const demand = row.metrics.averageDailyDemand;
        const coverDays = demand > 0 ? Math.round(usableStock / demand) : null;
        const recent = Object.entries(row.monthly).map(([month, q]) => `${month}: ${q}`).join('; ');
        let group = 'normal';
        if (row.reason === 'excluded_virtual_inactive_or_parent') group = 'excluded';
        else if (/mismatch|unit/.test(row.reason) || batches.some(b => Number(b.stock_quantity) < 0)) group = 'unsafe';
        else if (flag(product).is_dose_cut === true) group = 'dose';
        else if (observedDays < 60) group = 'new';
        else if (usableStock <= 0) group = 'empty';
        else if (row.metrics.positiveSaleLines === 0) group = 'never';
        else if (sinceLast >= 60 && row.metrics.netSalesDays <= 3) group = 'pause';
        else if (sinceLast >= 30 && row.metrics.netSalesDays < 10 && coverDays >= 90) group = 'slow';
        else if (row.metrics.netSalesDays < 10) group = 'occasional';
        return { ...row, group, recommendation: GROUPS[group], stock, usableStock, observedDays,
            sinceLast, totalNet, coverDays, recent };
    }).sort((a, b) => Object.keys(GROUPS).indexOf(a.group) - Object.keys(GROUPS).indexOf(b.group)
        || (b.sinceLast ?? 9999) - (a.sinceLast ?? 9999) || b.usableStock - a.usableStock);
}

function csv(value) {
    const s = String(value ?? '');
    return '"' + (/^[=+@-]/.test(s) ? "'" + s : s).replaceAll('"', '""') + '"';
}
const cell = v => String(v ?? '—').replaceAll('|', '/').replace(/[\r\n]/g, ' ');

export function renderReview(rows, asOf) {
    const counts = Object.fromEntries(Object.entries(GROUPS).map(([k, label]) => [label, rows.filter(r => r.group === k).length]));
    let md = `# Danh sách xem xét hạn chế nhập — ${asOf}\n\nĐây là khuyến nghị thương mại, không tự ngừng kinh doanh hoặc chặn nhập. Không loại thuốc thiết yếu chỉ vì bán ít; cần cân nhắc nhu cầu khách và chuyên môn dược.\n\n`;
    md += `Số liệu bán lẻ/TMĐT hoàn thành, trừ hàng trả, theo đơn vị cơ sở. Min/max 7/30 ngày theo nhu cầu bình quân từ lần bán đầu; nhóm ít lịch sử là định mức tham khảo, không phải chỉ tiêu phải nhập đủ. Không có lịch sử tồn theo ngày nên chưa loại trừ ảnh hưởng từng giai đoạn hết hàng.\n\n`;
    md += `Ưu tiên tạm không nhập: đã quan sát ít nhất 60 ngày, còn hàng còn hạn, chỉ bán 1–3 ngày và ít nhất 60 ngày chưa bán lại. Hạn chế nhập: ít nhất 30 ngày chưa bán lại, dưới 10 ngày bán và tồn ước đủ ít nhất 90 ngày. Nhóm chưa từng bán được tách riêng để kiểm tra khả năng hàng chưa từng được bày bán.\n\n`;
    md += '| Phân nhóm | Số SKU |\n|---|---:|\n' + Object.entries(counts).map(([label, n]) => `| ${label} | ${n} |`).join('\n') + '\n\n';
    for (const group of ['pause', 'slow', 'never', 'occasional']) {
        md += `## ${GROUPS[group]}\n\n| Mã | Mặt hàng | ĐVT | Bán ròng | Ngày có bán | Lần bán cuối | Tồn còn hạn | Tồn đủ ngày | Min / Max |\n|---|---|---|---:|---:|---|---:|---:|---|\n`;
        md += rows.filter(r => r.group === group).map(r => `| ${[r.code,r.name,r.unit,r.totalNet,r.metrics.netSalesDays,r.metrics.lastSaleDate,r.usableStock,r.coverDays,r.eligible ? `${r.min} / ${r.max}` : 'Chưa đặt'].map(cell).join(' | ')} |`).join('\n') + '\n\n';
    }
    return md;
}

function main() {
    const dir = process.argv[2];
    if (!dir || !path.isAbsolute(dir)) throw new Error('Provide absolute audit directory');
    const snapshot = JSON.parse(readFileSync(path.join(dir, 'before.json'), 'utf8'));
    const proposal = JSON.parse(readFileSync(path.join(dir, 'proposal.json'), 'utf8'));
    const rows = buildReview(snapshot, proposal);
    const columns = { code:'Mã SKU',name:'Mặt hàng',unit:'Đơn vị cơ sở',recommendation:'Khuyến nghị',
        observedDays:'Ngày quan sát',totalNet:'Bán ròng',sinceLast:'Ngày từ lần bán cuối',stock:'Tồn tổng',
        usableStock:'Tồn còn hạn',coverDays:'Tồn ước đủ ngày',min:'Min tham khảo',max:'Max tham khảo',confidence:'Độ tin cậy',recent:'Số lượng ròng theo tháng' };
    const write = (name, content) => writeFileSync(path.join(dir,name), content, { flag:'wx' });
    write('danh-sach-han-che-nhap.md', renderReview(rows,proposal.asOf));
    write('phan-loai-tat-ca-mat-hang.csv', '\uFEFF' + [Object.values(columns).map(csv).join(','),
        ...rows.map(r => Object.keys(columns).map(k => csv(r[k])).join(','))].join('\r\n'));
    write('slow-review.json', JSON.stringify(rows,null,2));
    console.log(JSON.stringify({ counts:Object.fromEntries(Object.keys(GROUPS).map(k=>[k,rows.filter(r=>r.group===k).length])),
        priority:rows.filter(r=>r.group==='pause').map(r=>({code:r.code,name:r.name,last:r.metrics.lastSaleDate,stock:r.usableStock,unit:r.unit})) },null,2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
