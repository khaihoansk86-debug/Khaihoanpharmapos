// js/features/pos/posUI.js
import { normalizeProductUnits, normalizeUnitName, unitIdentity } from '../../core/unitCatalog.js';
import { planFefoBatchAllocations } from './batchAllocationRules.js';
import { isComboCheckoutItem } from './comboCheckoutAdapter.js';

const vnd = (v) => new Intl.NumberFormat('vi-VN').format(v || 0) + 'đ';

function escapeHTML(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function inlineJSString(value) {
    return escapeHTML(JSON.stringify(String(value ?? '')));
}

export function getDoseIngredientDisplayCost(item = {}) {
    const selectedBatch = (item.batches || []).find(batch => String(batch.id) === String(item.batchId));
    const batchCost = Number(selectedBatch?.cost_price ?? selectedBatch?.costPrice ?? 0);
    const conversionRate = Number(item.conversionRate || 1) || 1;
    if (batchCost > 0) return batchCost * conversionRate;
    return Number(item.costPrice || 0);
}

export function getPOSProductStockDisplay(product = {}, baseUnit = {}) {
    const comboAvailability = product.comboAvailability;
    if (comboAvailability?.isCombo) {
        const quantity = Math.max(0, Number(comboAvailability.availableQuantity || 0));
        const unitName = normalizeUnitName(baseUnit.unit_name, 'Combo');
        return {
            quantity,
            unitName,
            label: `Bán được: ${quantity.toLocaleString('vi-VN')} ${unitName}`,
            detail: comboAvailability.bottleneck?.name
                ? `Giới hạn bởi: ${comboAvailability.bottleneck.name}`
                : 'Chưa xác định được thành phần giới hạn'
        };
    }

    const quantity = (product.product_batches || []).reduce(
        (sum, batch) => sum + Number(batch.stock_quantity || 0),
        0
    );
    const unitName = normalizeUnitName(baseUnit.unit_name);
    return {
        quantity,
        unitName,
        label: `Tồn: ${quantity.toLocaleString('vi-VN')} ${unitName}`.trim(),
        detail: ''
    };
}

export function getPOSBatchStockDisplay(batch = {}, item = {}) {
    const baseQuantity = Math.max(0, Number(batch.stock_quantity || 0));
    const conversionRate = Math.max(1, Number(item.conversionRate || 1) || 1);
    const unitName = normalizeUnitName(item.unit);
    const units = normalizeProductUnits(item.units || []);
    const baseUnit = units.find(unit => unit.is_base_unit)
        || units.find(unit => Number(unit.conversion_rate || 1) === 1)
        || {};
    const baseUnitName = normalizeUnitName(baseUnit.unit_name, unitName);
    const quantity = baseQuantity / conversionRate;
    const quantityLabel = quantity.toLocaleString('vi-VN', {
        maximumFractionDigits: 2
    });

    if (conversionRate === 1 || !baseUnitName || unitIdentity(baseUnitName) === unitIdentity(unitName)) {
        return {
            quantity,
            unitName,
            baseQuantity,
            baseUnitName,
            label: `Tồn: ${quantityLabel} ${unitName}`.trim()
        };
    }

    return {
        quantity,
        unitName,
        baseQuantity,
        baseUnitName,
        label: `Tồn: ${quantityLabel} ${unitName} (${baseQuantity.toLocaleString('vi-VN')} ${baseUnitName})`
    };
}

export function getPOSBatchAllocationDisplay(item = {}) {
    const requiredQuantity = Math.abs(
        Number(item.quantity || 0) * (Number(item.conversionRate || 1) || 1)
    );
    const batches = Array.isArray(item.batches) ? item.batches : [];
    if (requiredQuantity <= 0 || batches.length === 0) {
        return { allocations: [], isSplit: false, label: '', error: '' };
    }

    try {
        const allocations = planFefoBatchAllocations({
            requiredQuantity,
            batches,
            preferredBatchId: item.batchId || null
        });
        return {
            allocations,
            isSplit: allocations.length > 1,
            label: `Gợi ý xuất: ${allocations
                .map(allocation => `lô ${allocation.batchNumber} × ${allocation.quantity}`)
                .join(' + ')}`,
            error: ''
        };
    } catch (error) {
        return {
            allocations: [],
            isSplit: false,
            label: '',
            error: error?.message || 'Không đủ tồn kho.'
        };
    }
}

/**
 * Render kết quả tìm kiếm sản phẩm trong POS
 */
export function renderPOSSearchResults(products, query = '') {
    const suggestions = document.getElementById('posSearchSuggestions');
    if (!suggestions) return;

    let html = '';

    if (!products || products.length === 0) {
        html = `
            <div class="p-8 text-center text-slate-400">
                <i class="fa-solid fa-box-open text-4xl mb-3 opacity-20"></i>
                <p class="text-sm font-medium">Không tìm thấy sản phẩm nào</p>
            </div>`;
    } else {
        html = products.map(p => {
            const normalizedUnits = normalizeProductUnits(p.product_units || []);
            const baseUnit = normalizedUnits.find(u => u.is_base_unit) || normalizedUnits[0] || {};
            const baseUnitName = normalizeUnitName(baseUnit.unit_name, 'Viên');
            const stockDisplay = getPOSProductStockDisplay(p, baseUnit);
            
            return `
            <button type="button" onclick="window.selectProduct(${inlineJSString(p.product_code)})"
                 class="w-full text-left flex items-center justify-between p-4 hover:bg-blue-50 dark:hover:bg-blue-900/20 cursor-pointer border-b border-slate-100 dark:border-slate-800 last:border-0 group transition-all">
                <div class="flex flex-col gap-1">
                    <span class="font-black text-base text-slate-800 dark:text-white group-hover:text-blue-600 transition-colors">${escapeHTML(p.name)}</span>
                    <span class="text-xs font-bold uppercase text-slate-400 dark:text-slate-500 tracking-wider">${escapeHTML(p.product_code)} | ${escapeHTML(p.active_ingredient || '')}</span>
                    <div class="flex items-center gap-2 mt-1">
                        <span class="text-xs font-black text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20 px-2 py-0.5 rounded-md border border-emerald-100 dark:border-emerald-800/50">
                            <i class="fa-solid ${p.comboAvailability?.isCombo ? 'fa-layer-group' : 'fa-warehouse'} mr-1"></i>${escapeHTML(stockDisplay.label)}
                        </span>
                        ${stockDisplay.detail ? `<span class="text-[10px] font-bold text-amber-600">${escapeHTML(stockDisplay.detail)}</span>` : ''}
                    </div>
                </div>
                <div class="text-right">
                    <div class="font-black text-lg text-blue-600 dark:text-blue-400 font-mono">${vnd(baseUnit.retail_price)}</div>
                    <div class="text-xs text-slate-400 font-black uppercase tracking-wider">${escapeHTML(baseUnitName)}</div>
                </div>
            </button>`;
        }).join('');
    }

    if (query) {
        html += `
            <button type="button" onclick="window.openCustomItemModal(${inlineJSString(query)})"
                 class="w-full text-left flex items-center justify-between p-4 bg-amber-50 dark:bg-amber-900/20 hover:bg-amber-100 dark:hover:bg-amber-900/40 cursor-pointer border-t border-amber-200 dark:border-amber-800 transition-all">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-full bg-amber-500/20 flex items-center justify-center text-amber-600">
                        <i class="fa-solid fa-plus text-lg"></i>
                    </div>
                    <div>
                        <span class="font-black text-base text-amber-700 dark:text-amber-400">Thêm hàng ngoài DM: "${escapeHTML(query)}"</span>
                        <div class="text-xs font-bold text-amber-600/70 mt-0.5">Nhấn để nhập giá & số lượng nhanh</div>
                    </div>
                </div>
                <i class="fa-solid fa-chevron-right text-amber-400"></i>
            </div>
        `;
    }

    suggestions.innerHTML = html;
    suggestions.classList.remove('hidden');
}

/**
 * Render giỏ hàng POS
 */
export function renderCart(cart) {
    const cartBody = document.getElementById('cartBody');
    const emptyCart = document.getElementById('emptyCart');
    const itemCount = document.getElementById('cartItemCount');
    const totalItemsBadge = document.getElementById('totalItemsBadge');
    const mobileTotalItemsBadge = document.getElementById('mobileTotalItemsBadge');

    const returnSection = document.getElementById('returnSection');
    const returnCartBody = document.getElementById('returnCartBody');
    const returnTotalDisplay = document.getElementById('returnTotalDisplay');

    const normalItems = cart.filter(item => item.originalQuantity === undefined);
    const returnItems = cart.filter(item => item.originalQuantity !== undefined);

    if (cart.length === 0) {
        if (cartBody) cartBody.innerHTML = '';
        if (emptyCart) emptyCart.classList.remove('hidden');
        if (itemCount) itemCount.textContent = '0';
        if (totalItemsBadge) totalItemsBadge.textContent = '0 món';
        if (mobileTotalItemsBadge) mobileTotalItemsBadge.textContent = '0 món';
        if (returnSection) returnSection.classList.add('hidden');
        updateTotals(0);
        return;
    }

    if (itemCount) itemCount.textContent = cart.length;
    if (totalItemsBadge) totalItemsBadge.textContent = `${cart.length} món`;
    if (mobileTotalItemsBadge) mobileTotalItemsBadge.textContent = `${cart.length} món`;

    let subtotal = 0;
    let returnTotal = 0;

    const generateItemHTML = (item, index, isReturn) => {
        const itemTotal = item.price * item.quantity;
        const isCombo = isComboCheckoutItem(item);
        const allocationDisplay = isReturn
            ? { label: '', error: '', isSplit: false }
            : (isCombo
                ? { label: '', error: '', isSplit: false }
                : getPOSBatchAllocationDisplay(item));
        
        const returnInfo = isReturn ? `<div class="text-[10px] text-emerald-600 font-bold uppercase mt-1">Gốc: ${escapeHTML(item.originalQuantity)} | Có thể trả: ${escapeHTML(item.maxReturnQuantity)}</div>` : '';
        
        const batchOptions = (item.batches || []).map(b => {
            const expiryStr = b.expiry_date ? new Date(b.expiry_date).toLocaleDateString('vi-VN') : '';
            const selected = String(b.id) === String(item.batchId) ? 'selected' : '';
            const stockDisplay = getPOSBatchStockDisplay(b, item);
            return `<option value="${escapeHTML(b.id)}" ${selected}>Lô: ${escapeHTML(b.batch_number)} - HSD: ${escapeHTML(expiryStr)} - ${escapeHTML(stockDisplay.label)}</option>`;
        }).join('');

        const batchDisplay = isCombo ? `
            <div class="mt-1.5 flex items-center gap-1.5 rounded-lg border border-blue-200/70 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 px-2.5 py-1.5 text-[11px] font-extrabold text-blue-700 dark:text-blue-400">
                <i class="fa-solid fa-boxes-stacked"></i>
                Tự chọn lô theo thành phần combo
            </div>
        ` : `
            <select onchange="window.selectBatchForItem(${inlineJSString(item.cartId)}, this.value)"
                    class="mt-1.5 block w-full text-base md:text-xs font-extrabold bg-amber-50/60 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400 border border-amber-200/50 dark:border-amber-900/50 rounded-lg px-2.5 py-2 md:py-1.5 outline-none focus:ring-1 focus:ring-amber-500 transition-all cursor-pointer">
                ${batchOptions || '<option value="">Chưa có lô</option>'}
            </select>
        `;
        const allocationDisplayHtml = allocationDisplay.error
            ? `<div class="mt-1.5 text-[11px] font-bold text-red-600">${escapeHTML(allocationDisplay.error)}</div>`
            : (allocationDisplay.label
                ? `<div class="mt-1.5 text-[11px] font-bold ${allocationDisplay.isSplit ? 'text-blue-600' : 'text-slate-500'}">${escapeHTML(allocationDisplay.label)}</div>`
                : '');

        const deleteBtn = isReturn ? '' : `<button type="button" onclick="window.removeFromCart(${inlineJSString(item.cartId)})" aria-label="Xóa ${escapeHTML(item.name)} khỏi giỏ" class="min-w-11 min-h-11 flex items-center justify-center text-slate-400 hover:text-red-500 transition-all"><i class="fa-solid fa-circle-xmark"></i></button>`;
        
        const isIng = item.isIngredient === true;
        const ingBadge = isIng ? `<span class="ml-2 px-2 py-0.5 text-[9px] bg-violet-100 dark:bg-violet-900/40 text-violet-750 dark:text-violet-400 font-black rounded-md uppercase tracking-wider shrink-0"><i class="fa-solid fa-mortar-pestle mr-0.5"></i>Thành phần</span>` : '';
        
        let priceDisplay = vnd(item.price);
        let totalDisplayHTML = `${isReturn ? '-' : ''}${vnd(itemTotal)}`;

        if (isIng) {
            const displayCost = getDoseIngredientDisplayCost(item);
            const displayCostTotal = displayCost * Number(item.quantity || 0);
            priceDisplay = `
                <span class="text-[10px] text-slate-400 dark:text-slate-500 block font-black uppercase tracking-wider leading-none mb-0.5">Giá vốn</span>
                <span class="font-black text-violet-600 dark:text-violet-400">${vnd(displayCost)}</span>
            `;
            totalDisplayHTML = `
                <span class="font-black text-violet-600 dark:text-violet-400">${vnd(displayCostTotal)}</span>
                <span class="text-[10px] text-slate-400 dark:text-slate-500 block font-black uppercase tracking-wider leading-none mt-0.5">Không thu khách</span>
            `;
        }

        return `
        <div class="flex flex-col gap-2.5 px-3 py-3.5 md:grid md:grid-cols-12 md:gap-2 md:px-4 md:py-4 md:items-center border-b border-slate-100 dark:border-slate-800 hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-all group">
            <div class="hidden md:block md:col-span-1 text-center text-base font-black text-slate-400">${index + 1}</div>
            
            <div class="md:col-span-5 flex flex-col min-w-0">
                <div class="flex items-start md:items-center justify-between gap-2">
                    <div class="flex items-start md:items-center gap-2 min-w-0 flex-1">
                        <span class="md:hidden inline-flex items-center justify-center min-w-6 h-6 px-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-black text-slate-500 shrink-0 mt-0.5">${index + 1}</span>
                        <span class="font-black text-base sm:text-lg text-slate-800 dark:text-white leading-snug break-words md:truncate">${escapeHTML(item.name)}</span>
                        ${ingBadge}
                    </div>
                    ${deleteBtn}
                </div>
                <div class="flex items-center gap-1.5 mt-1.5 flex-wrap">
                    ${normalizeProductUnits(item.units || []).map(u => `
                        <button type="button" onclick="window.updateItemUnit(${inlineJSString(item.cartId)}, ${inlineJSString(normalizeUnitName(u.unit_name))})"
                                class="min-h-8 text-xs md:text-[11px] font-black uppercase px-2.5 py-1 rounded-md transition-all cursor-pointer border ${
                                    unitIdentity(u.unit_name) === unitIdentity(item.unit)
                                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm' 
                                    : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                                }">
                            ${escapeHTML(normalizeUnitName(u.unit_name))}
                        </button>
                    `).join('')}
                </div>
                ${batchDisplay}
                ${allocationDisplayHtml}
                ${returnInfo}
            </div>

            <div class="flex items-center justify-between gap-2 pt-2 border-t border-slate-100/80 dark:border-slate-800/80 md:contents md:pt-0 md:border-0">
                <div class="md:col-span-2 flex items-center justify-start md:justify-center">
                    <div class="flex items-center bg-slate-100 dark:bg-slate-800 rounded-xl p-1 border border-slate-200 dark:border-slate-700">
                        <button type="button" onclick="window.updateQuantity(${inlineJSString(item.cartId)}, -1)" aria-label="Giảm số lượng ${escapeHTML(item.name)}" class="w-11 h-11 flex items-center justify-center text-slate-500 hover:text-blue-600 transition-colors"><i class="fa-solid fa-minus text-sm"></i></button>
                        <input type="number" inputmode="decimal" value="${escapeHTML(item.quantity)}"
                               onchange="window.setItemQuantity(${inlineJSString(item.cartId)}, this.value)"
                               class="w-12 sm:w-14 text-center bg-transparent border-none text-base sm:text-lg font-black p-0 focus:ring-0 text-slate-800 dark:text-white font-mono">
                        <button type="button" onclick="window.updateQuantity(${inlineJSString(item.cartId)}, 1)" aria-label="Tăng số lượng ${escapeHTML(item.name)}" class="w-11 h-11 flex items-center justify-center text-slate-500 hover:text-blue-600 transition-colors"><i class="fa-solid fa-plus text-sm"></i></button>
                    </div>
                </div>

                <div class="md:contents flex flex-col items-end text-right min-w-0">
                    <div class="md:col-span-2 text-right font-bold md:font-black text-xs md:text-base text-slate-500 dark:text-slate-350 font-mono">
                        <span class="md:hidden">Đơn giá: </span>${priceDisplay}
                    </div>

                    <div class="md:col-span-2 text-right font-black text-base md:text-lg ${isReturn ? 'text-rose-600 dark:text-rose-400' : (isIng ? 'text-violet-600 dark:text-violet-400' : 'text-slate-800 dark:text-white')} font-mono">
                        ${totalDisplayHTML}
                    </div>
                </div>
            </div>
        </div>`;
    };

    if (normalItems.length > 0) {
        if (emptyCart) emptyCart.classList.add('hidden');
        
        const doseCutBanner = window.POS_DOSE_CUT_MODE ? `
            <div class="mx-2 my-2 p-3.5 rounded-2xl bg-violet-50 dark:bg-violet-950/20 border border-violet-100 dark:border-violet-900/30 flex items-start gap-2.5 text-xs text-violet-750 dark:text-violet-300 shadow-sm">
                <i class="fa-solid fa-circle-info text-base text-violet-500 mt-0.5 shrink-0 animate-pulse"></i>
                <div class="leading-relaxed">
                    <span class="font-black uppercase tracking-wider block mb-0.5 text-violet-850 dark:text-violet-400">💡 Chế độ bán cắt liều</span>
                    Các thành phần physical thuốc đã thêm sẽ hiển thị giá vốn để kiểm soát định lượng, nhưng không cộng vào tiền khách cần trả; tồn kho lô vẫn được tự động trừ chính xác.
                </div>
            </div>
        ` : '';

        cartBody.innerHTML = doseCutBanner + normalItems.map((item, index) => {
            subtotal += item.price * item.quantity;
            return generateItemHTML(item, index, false);
        }).join('');
    } else {
        if (emptyCart) emptyCart.classList.remove('hidden');
        if (cartBody) cartBody.innerHTML = '';
    }

    if (returnItems.length > 0) {
        if (returnSection) returnSection.classList.remove('hidden');
        if (returnCartBody) {
            returnCartBody.innerHTML = returnItems.map((item, index) => {
                returnTotal += item.price * item.quantity;
                return generateItemHTML(item, index, true);
            }).join('');
        }
        if (returnTotalDisplay) returnTotalDisplay.textContent = '-' + vnd(returnTotal);
    } else {
        if (returnSection) returnSection.classList.add('hidden');
    }

    updateTotals(subtotal - returnTotal);
}



/**
 * Render bảng chọn lô hàng cho một mặt hàng trong giỏ
 */
export function renderBatchPicker(item) {
    const pickerBody = document.getElementById('batchPickerBody');
    const productName = document.getElementById('batchPickerProductName');
    if (!pickerBody || !productName) return;

    productName.textContent = item.name;
    
    if (!item.batches || item.batches.length === 0) {
        pickerBody.innerHTML = '<div class="p-8 text-center text-slate-400">Không có dữ liệu lô hàng.</div>';
    } else {
        pickerBody.innerHTML = item.batches.map((batch, index) => {
            const isSelected = String(batch.id) === String(item.batchId);
            const isOldest = index === 0; // Giả định danh sách đã sort theo date tăng dần
            const expiryStr = batch.expiry_date ? new Date(batch.expiry_date).toLocaleDateString('vi-VN') : '---';
            const stockStr = batch.stock_quantity.toLocaleString('vi-VN');
            
            return `
            <button type="button" onclick="window.selectBatchForItem(${inlineJSString(item.cartId)}, ${inlineJSString(batch.id)})"
                 class="w-full text-left p-4 rounded-2xl border-2 transition-all cursor-pointer flex items-center justify-between gap-4
                        ${isSelected ? 'border-blue-600 bg-blue-50 dark:bg-blue-900/20' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-300'}">
                <div class="flex-1">
                    <div class="flex items-center gap-2 mb-1">
                        <span class="font-black text-slate-800 dark:text-white">${escapeHTML(batch.batch_number || 'Không mã')}</span>
                        ${isOldest ? '<span class="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-orange-500 text-white">Gợi ý (Cũ nhất)</span>' : ''}
                        ${isSelected ? '<i class="fa-solid fa-circle-check text-blue-600 text-lg"></i>' : ''}
                    </div>
                    <div class="flex items-center gap-4 text-xs font-bold">
                        <span class="text-slate-500 italic">HSD: <span class="text-orange-500">${escapeHTML(expiryStr)}</span></span>
                        <span class="text-slate-500 italic">Tồn: <span class="text-blue-600 dark:text-blue-400">${escapeHTML(stockStr)}</span></span>
                    </div>
                </div>
            </button>`;
        }).join('');
    }

    const batchModal = document.getElementById('batchPickerModal');
    if (batchModal) batchModal.classList.remove('hidden');
}

function updateTotals(subtotal) {
    const discountEl = document.getElementById('discountAmount');
    const isStockExportMode = window.POS_INTERNAL_MODE === true || window.POS_ECOMMERCE_MODE === true || window.POS_DOSE_CUT_MODE === true;
    const discount = isStockExportMode ? 0 : (parseInt(discountEl?.value || '0') || 0);
    const total = subtotal - discount;

    const isInternal = window.POS_INTERNAL_MODE === true;

    const subtotalEl = document.getElementById('subtotal');
    if (subtotalEl) subtotalEl.textContent = isInternal ? '-' + vnd(subtotal) : vnd(subtotal);

    const discountDisplay = document.getElementById('discount');
    if (discountDisplay) discountDisplay.textContent = vnd(discount);

    const totalDisplay = document.getElementById('totalFinalDisplay');
    const formattedTotal = isInternal ? '-' + vnd(total) : vnd(total);
    if (totalDisplay) totalDisplay.textContent = formattedTotal;

    const mobileTotalDisplay = document.getElementById('mobileTotalFinalDisplay');
    if (mobileTotalDisplay) mobileTotalDisplay.textContent = formattedTotal;

    updateChange();
}

export function updateChange() {
    const totalText = document.getElementById('totalFinalDisplay')?.textContent || '0';
    const isNegative = totalText.includes('-');
    const totalVal = parseInt(totalText.replace(/[^0-9]/g, '')) || 0;
    const total = isNegative ? -totalVal : totalVal;
    const received = parseInt(document.getElementById('amountReceived')?.value || '0') || 0;
    
    const isStockExportMode = window.POS_INTERNAL_MODE === true || window.POS_ECOMMERCE_MODE === true || window.POS_DOSE_CUT_MODE === true;
    const change = isStockExportMode ? 0 : Math.max(0, received - total);
    
    const changeEl = document.getElementById('changeAmount');
    if (changeEl) changeEl.textContent = vnd(change);
    
    // Notify posController to update QR if needed
}

export function showSuccessModal(orderCode) {
    const modal = document.getElementById('paymentSuccessModal');
    const content = document.getElementById('successModalContent');
    const codeEl = document.getElementById('successOrderCode');
    
    if (modal && content && codeEl) {
        codeEl.textContent = `#${orderCode}`;
        modal.classList.remove('hidden');
        setTimeout(() => {
            content.classList.remove('scale-90', 'opacity-0');
            content.classList.add('scale-100', 'opacity-100');
        }, 10);
    }
}

export function closeSuccessModal() {
    const modal = document.getElementById('paymentSuccessModal');
    if (modal) modal.classList.add('hidden');
}
