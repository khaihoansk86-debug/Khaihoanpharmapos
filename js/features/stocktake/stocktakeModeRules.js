export const STOCKTAKE_MODES = Object.freeze({
    BY_PRODUCT: 'by_product',
    FULL: 'full'
});

export function normalizeStocktakeMode(mode) {
    return mode === STOCKTAKE_MODES.FULL
        ? STOCKTAKE_MODES.FULL
        : STOCKTAKE_MODES.BY_PRODUCT;
}

export function getActiveStocktakeProducts(allProducts = [], {
    mode = STOCKTAKE_MODES.BY_PRODUCT,
    selectedProductIds = []
} = {}) {
    const catalog = Array.isArray(allProducts) ? allProducts : [];
    if (normalizeStocktakeMode(mode) === STOCKTAKE_MODES.FULL) {
        return catalog;
    }

    const byId = new Map(catalog.map(product => [String(product.productId), product]));
    const seen = new Set();
    const active = [];

    (Array.isArray(selectedProductIds) ? selectedProductIds : []).forEach(rawId => {
        const key = String(rawId || '');
        if (!key || seen.has(key)) return;
        const product = byId.get(key);
        if (!product) return;
        seen.add(key);
        active.push(product);
    });

    return active;
}

function normalizeLookupText(value) {
    return String(value || '').trim().toLocaleLowerCase('vi');
}

export function formatQuickAddOptionLabel(product = {}) {
    const code = String(product.productCode || '').trim();
    const name = String(product.productName || '').trim();
    return code ? `${name} [${code}]` : name;
}

export function findBestMatchingCatalogProduct(allProducts = [], rawQuery = '', alreadySelectedIds = []) {
    const query = normalizeLookupText(rawQuery);
    if (!query) return null;

    const catalog = Array.isArray(allProducts) ? allProducts : [];
    const selectedSet = new Set((Array.isArray(alreadySelectedIds) ? alreadySelectedIds : []).map(String));

    // 1. Exact formatted datalist option label ("Name [CODE]")
    const exactOption = catalog.find(product => normalizeLookupText(formatQuickAddOptionLabel(product)) === query);
    if (exactOption) return exactOption;

    // 2. Exact product code or barcode
    const exactCode = catalog.find(product =>
        normalizeLookupText(product.productCode) === query
        || (product.barcode && normalizeLookupText(product.barcode) === query)
    );
    if (exactCode) return exactCode;

    // 3. Extract bracketed code if user typed/selected "Name [SP123]"
    const bracketMatch = query.match(/\[([^\]]+)\]$/);
    if (bracketMatch) {
        const extractedCode = normalizeLookupText(bracketMatch[1]);
        const byBracketCode = catalog.find(product => normalizeLookupText(product.productCode) === extractedCode);
        if (byBracketCode) return byBracketCode;
    }

    // 4. Exact product name (prefer unselected first)
    const exactNameMatches = catalog.filter(product => normalizeLookupText(product.productName) === query);
    if (exactNameMatches.length > 0) {
        return exactNameMatches.find(product => !selectedSet.has(String(product.productId))) || exactNameMatches[0];
    }

    // 5. Partial match on code or name (prefer unselected first)
    const partialMatches = catalog.filter(product =>
        normalizeLookupText(product.productName).includes(query)
        || normalizeLookupText(product.productCode).includes(query)
    );
    if (partialMatches.length > 0) {
        return partialMatches.find(product => !selectedSet.has(String(product.productId))) || partialMatches[0];
    }

    return null;
}

export function resolveZaloAuditSnapshotProducts(allProducts = [], snapshotTasks = []) {
    const catalog = Array.isArray(allProducts) ? allProducts : [];
    const tasks = Array.isArray(snapshotTasks) ? snapshotTasks : [];

    const byId = new Map(catalog.map(product => [String(product.productId), product]));
    const byCode = new Map();
    catalog.forEach(product => {
        const code = normalizeLookupText(product.productCode);
        if (code && !byCode.has(code)) byCode.set(code, product);
    });

    const matchedIds = [];
    const seen = new Set();
    const missingTasks = [];

    tasks.forEach(task => {
        if (!task || typeof task !== 'object') return;
        const candidateId = String(task.product_id || task.productId || task.id || '').trim();
        const candidateCode = normalizeLookupText(task.product_code || task.productCode || '');

        const found = (candidateId && byId.get(candidateId))
            || (candidateCode && byCode.get(candidateCode))
            || null;

        if (found) {
            const key = String(found.productId);
            if (!seen.has(key)) {
                seen.add(key);
                matchedIds.push(key);
            }
        } else {
            missingTasks.push({
                productId: candidateId || null,
                productCode: task.product_code || task.productCode || null,
                productName: task.product_name || task.productName || 'Sản phẩm không rõ'
            });
        }
    });

    return { matchedIds, missingTasks };
}

export function formatVietnamDateKey(date = new Date()) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date(date));
}
