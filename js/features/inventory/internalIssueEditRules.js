function toFiniteNumber(value, fallback = 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

export function normalizeInternalIssueEditLines(items = [], currentCostByKey = new Map()) {
    return (items || []).map((item) => {
        const originalQty = Math.abs(toFiniteNumber(item.quantity_base, 0));
        const originalCostPrice = Math.max(0, toFiniteNumber(item.cost_price, 0));
        const batchCost = item.batch_id ? currentCostByKey.get(`batch:${item.batch_id}`) : null;
        const unitCost = item.product_id ? currentCostByKey.get(`unit:${item.product_id}`) : null;
        const currentCatalogCost = batchCost !== null && batchCost !== undefined && batchCost > 0
            ? batchCost
            : (unitCost !== null && unitCost !== undefined && unitCost > 0 ? unitCost : null);

        return {
            itemId: item.id,
            productId: item.product_id || null,
            productName: item.products?.name || item.product_name || 'Sản phẩm không rõ',
            productCode: item.products?.product_code || item.product_code || '',
            batchId: item.batch_id || null,
            batchNumber: item.batch_number || '---',
            expiryDate: item.expiry_date || '---',
            reason: item.reason || 'other',
            originalQty,
            qty: originalQty,
            originalCostPrice,
            costPrice: originalCostPrice,
            currentCatalogCost,
            removed: false
        };
    });
}

export function validateInternalIssueEdit({ lines = [], reason = '' } = {}) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
        return {
            valid: false,
            error: 'Vui lòng nhập lý do sửa phiếu xuất.'
        };
    }

    if (!Array.isArray(lines) || lines.length === 0) {
        return {
            valid: false,
            error: 'Phiếu xuất không có dòng hàng nào để sửa.'
        };
    }

    const activeLines = lines.filter((line) => !line.removed);
    if (activeLines.length === 0) {
        return {
            valid: false,
            error: 'Không thể bỏ hết tất cả dòng hàng. Nếu muốn hủy toàn bộ phiếu, hãy dùng nút "Hủy".'
        };
    }

    let originalTotalCost = 0;
    let newTotalCost = 0;
    let removedCount = 0;
    let modifiedCount = 0;
    let stockRestoredTotal = 0;
    let stockDeductedTotal = 0;
    const payloadLines = [];

    for (const line of lines) {
        const originalQty = Math.abs(toFiniteNumber(line.originalQty, 0));
        const originalCost = Math.max(0, toFiniteNumber(line.originalCostPrice, 0));
        originalTotalCost += originalQty * originalCost;

        if (line.removed) {
            removedCount += 1;
            stockRestoredTotal += originalQty;
            payloadLines.push({
                item_id: line.itemId,
                quantity: 0,
                cost_price: originalCost,
                removed: true
            });
            continue;
        }

        const nextQty = Number(line.qty);
        const nextCost = Number(line.costPrice);

        if (!Number.isFinite(nextQty) || nextQty <= 0) {
            return {
                valid: false,
                error: `Số lượng xuất của "${line.productName || 'sản phẩm'}" phải lớn hơn 0.`
            };
        }

        if (!Number.isFinite(nextCost) || nextCost < 0) {
            return {
                valid: false,
                error: `Giá vốn của "${line.productName || 'sản phẩm'}" không hợp lệ.`
            };
        }

        const qtyDelta = originalQty - nextQty;
        if (qtyDelta > 0) stockRestoredTotal += qtyDelta;
        if (qtyDelta < 0) stockDeductedTotal += Math.abs(qtyDelta);

        if (nextQty !== originalQty || nextCost !== originalCost) {
            modifiedCount += 1;
        }

        newTotalCost += nextQty * nextCost;
        payloadLines.push({
            item_id: line.itemId,
            quantity: nextQty,
            cost_price: nextCost,
            removed: false
        });
    }

    if (removedCount === 0 && modifiedCount === 0) {
        return {
            valid: false,
            error: 'Chưa có thay đổi nào trên phiếu xuất để lưu.'
        };
    }

    return {
        valid: true,
        error: null,
        summary: {
            reason: cleanReason,
            originalTotalCost,
            newTotalCost,
            costDelta: newTotalCost - originalTotalCost,
            remainingCount: activeLines.length,
            removedCount,
            modifiedCount,
            stockRestoredTotal,
            stockDeductedTotal
        },
        payloadLines
    };
}

export function buildEditInternalIssueRpcPayload({ documentId, reason, lines } = {}) {
    if (!documentId) {
        return { ok: false, error: 'Thiếu mã phiếu xuất cần sửa.' };
    }
    const validation = validateInternalIssueEdit({ lines, reason });
    if (!validation.valid) {
        return { ok: false, error: validation.error };
    }
    return {
        ok: true,
        error: null,
        summary: validation.summary,
        rpcArgs: {
            p_document_id: documentId,
            p_reason: validation.summary.reason,
            p_lines: validation.payloadLines
        }
    };
}
