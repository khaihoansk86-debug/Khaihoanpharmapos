const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeElement(id, initialClasses = [], initialAttrs = {}) {
    const classes = new Set(initialClasses);
    const attrs = { ...initialAttrs };
    return {
        id,
        value: '',
        innerHTML: '',
        textContent: '',
        className: '',
        disabled: false,
        dataset: {},
        classList: {
            add: (...cls) => cls.forEach(c => classes.add(c)),
            remove: (...cls) => cls.forEach(c => classes.delete(c)),
            toggle: (c, force) => {
                const shouldHave = force === undefined ? !classes.has(c) : Boolean(force);
                if (shouldHave) classes.add(c);
                else classes.delete(c);
            },
            contains: (c) => classes.has(c)
        },
        setAttribute: (k, v) => { attrs[k] = String(v); },
        removeAttribute: (k) => { delete attrs[k]; },
        hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrs, k),
        reset: () => {},
        focus: () => {}
    };
}

describe('cashbook expense modal state reset', () => {
    const controllerSource = fs.readFileSync(
        path.join(process.cwd(), 'js/features/pos/invoicesController.js'),
        'utf8'
    ).replace(/\r\n/g, '\n');

    function extractFunction(name) {
        const start = controllerSource.indexOf(`function ${name}(`);
        if (start === -1) throw new Error(`Missing function ${name}`);
        let depth = 0;
        let inBody = false;
        for (let i = start; i < controllerSource.length; i++) {
            const ch = controllerSource[i];
            if (ch === '{') { depth++; inBody = true; }
            else if (ch === '}') {
                depth--;
                if (inBody && depth === 0) return controllerSource.slice(start, i + 1);
            }
        }
        throw new Error(`Unclosed function ${name}`);
    }

    test('opening expense modal after shift-close income modal restores standard fields and required attributes', () => {
        const elements = {
            cashbookModal: makeElement('cashbookModal', ['hidden']),
            cashbookForm: makeElement('cashbookForm'),
            cashbookModalTitle: makeElement('cashbookModalTitle'),
            cashbookModalIcon: makeElement('cashbookModalIcon'),
            cbCategory: makeElement('cbCategory'),
            btnSaveCashbook: makeElement('btnSaveCashbook'),
            incomeModeGroup: makeElement('incomeModeGroup', ['hidden']),
            shiftIncomeGroup: makeElement('shiftIncomeGroup', ['hidden']),
            cbStandardFields: makeElement('cbStandardFields'),
            cbShiftCloseFields: makeElement('cbShiftCloseFields', ['hidden']),
            cbAmount: makeElement('cbAmount', [], { required: 'true' }),
            cbCashAmount: makeElement('cbCashAmount'),
            cbBankAmount: makeElement('cbBankAmount'),
            cbPerformer: makeElement('cbPerformer'),
            cbDescription: makeElement('cbDescription'),
            cbRealtimeDifference: makeElement('cbRealtimeDifference', ['hidden'])
        };

        const sandbox = {
            modalType: 'income',
            incomeMode: 'shift_close',
            realtimePosSuggestion: null,
            EXPENSE_CATEGORIES: ['Chi phí văn phòng phẩm / vật tư', 'Chi khác'],
            document: {
                getElementById: (id) => elements[id] || null,
                querySelectorAll: () => []
            },
            localStorage: {
                getItem: () => JSON.stringify({ name: 'Hùng' })
            },
            loadRealtimePosSuggestion: () => {},
            renderRealtimeSuggestionPreview: () => {},
            vnd: (v) => `${v}đ`
        };

        const script = [
            extractFunction('setIncomeMode'),
            extractFunction('updateRealtimeDifferencePreview'),
            extractFunction('setStandardCashbookFieldsVisible'),
            extractFunction('openCashbookModal'),
            extractFunction('closeCashbookModal'),
            'this.openCashbookModal = openCashbookModal;',
            'this.closeCashbookModal = closeCashbookModal;'
        ].join('\n\n');

        vm.runInNewContext(script, sandbox);

        // 1. Open Income modal (defaults to shift_close, which hides cbStandardFields)
        sandbox.openCashbookModal('income');
        expect(elements.cbStandardFields.classList.contains('hidden')).toBe(true);
        expect(elements.cbShiftCloseFields.classList.contains('hidden')).toBe(false);
        expect(elements.cbAmount.hasAttribute('required')).toBe(false);
        expect(elements.cbCashAmount.hasAttribute('required')).toBe(true);

        // 2. Close modal and open Expense modal
        sandbox.closeCashbookModal();
        sandbox.openCashbookModal('expense');

        expect(elements.cashbookModalTitle.textContent).toBe('Lập Phiếu Chi');
        expect(elements.incomeModeGroup.classList.contains('hidden')).toBe(true);
        expect(elements.shiftIncomeGroup.classList.contains('hidden')).toBe(true);
        expect(elements.cbStandardFields.classList.contains('hidden')).toBe(false);
        expect(elements.cbShiftCloseFields.classList.contains('hidden')).toBe(true);
        expect(elements.cbAmount.hasAttribute('required')).toBe(true);
        expect(elements.cbCashAmount.hasAttribute('required')).toBe(false);
        expect(elements.cbCategory.disabled).toBe(false);
        expect(elements.cbPerformer.value).toBe('Hùng');
    });

    test('opening expense modal directly without closing income modal first also restores standard fields', () => {
        const elements = {
            cashbookModal: makeElement('cashbookModal', ['hidden']),
            cashbookForm: makeElement('cashbookForm'),
            cashbookModalTitle: makeElement('cashbookModalTitle'),
            cashbookModalIcon: makeElement('cashbookModalIcon'),
            cbCategory: makeElement('cbCategory'),
            btnSaveCashbook: makeElement('btnSaveCashbook'),
            incomeModeGroup: makeElement('incomeModeGroup', ['hidden']),
            shiftIncomeGroup: makeElement('shiftIncomeGroup', ['hidden']),
            cbStandardFields: makeElement('cbStandardFields'),
            cbShiftCloseFields: makeElement('cbShiftCloseFields', ['hidden']),
            cbAmount: makeElement('cbAmount', [], { required: 'true' }),
            cbCashAmount: makeElement('cbCashAmount'),
            cbBankAmount: makeElement('cbBankAmount'),
            cbPerformer: makeElement('cbPerformer'),
            cbDescription: makeElement('cbDescription'),
            cbRealtimeDifference: makeElement('cbRealtimeDifference', ['hidden'])
        };

        const sandbox = {
            modalType: 'income',
            incomeMode: 'shift_close',
            realtimePosSuggestion: { total: 500000, cashTotal: 500000, bankTotal: 0 },
            EXPENSE_CATEGORIES: ['Chi phí văn phòng phẩm / vật tư', 'Chi khác'],
            document: {
                getElementById: (id) => elements[id] || null,
                querySelectorAll: () => []
            },
            localStorage: { getItem: () => null },
            loadRealtimePosSuggestion: () => {},
            renderRealtimeSuggestionPreview: () => {},
            vnd: (v) => `${v}đ`
        };

        const script = [
            extractFunction('setIncomeMode'),
            extractFunction('updateRealtimeDifferencePreview'),
            extractFunction('setStandardCashbookFieldsVisible'),
            extractFunction('openCashbookModal'),
            'this.openCashbookModal = openCashbookModal;'
        ].join('\n\n');

        vm.runInNewContext(script, sandbox);

        sandbox.openCashbookModal('income');
        sandbox.openCashbookModal('expense');

        expect(elements.cbStandardFields.classList.contains('hidden')).toBe(false);
        expect(elements.cbShiftCloseFields.classList.contains('hidden')).toBe(true);
        expect(elements.cbAmount.hasAttribute('required')).toBe(true);
        expect(elements.cbCashAmount.hasAttribute('required')).toBe(false);
        expect(elements.cbRealtimeDifference.classList.contains('hidden')).toBe(true);
    });
});
