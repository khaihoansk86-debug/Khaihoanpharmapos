const fs = require('fs');
const path = require('path');

describe('POS iPhone & mobile responsive layout', () => {
    const posHtml = fs.readFileSync(path.join(process.cwd(), 'pages/pos.html'), 'utf8');
    const posUI = fs.readFileSync(path.join(process.cwd(), 'js/features/pos/posUI.js'), 'utf8');
    const posController = fs.readFileSync(path.join(process.cwd(), 'js/features/pos/posController.js'), 'utf8');
    const layoutJs = fs.readFileSync(path.join(process.cwd(), 'js/components/layout.js'), 'utf8');

    test('uses iOS safe-area viewport and dynamic viewport height without trapping scroll on mobile', () => {
        expect(posHtml).toContain('viewport-fit=cover');
        expect(posHtml).toContain('min-h-[100dvh] lg:h-[100dvh]');
        expect(posHtml).toContain('overflow-visible lg:overflow-hidden');
        expect(posHtml).toContain('safe-bottom-bar');
    });

    test('keeps HTML div tags balanced in pos.html', () => {
        const opens = (posHtml.match(/<div\b/g) || []).length;
        const closes = (posHtml.match(/<\/div>/g) || []).length;
        expect(opens).toBe(closes);
    });

    test('renders cart items as vertical mobile cards instead of forcing 600px horizontal scroll', () => {
        expect(posHtml).not.toContain('<div class="min-w-[600px]');
        expect(posHtml).toContain('md:min-w-[600px]');
        expect(posHtml).toContain('hidden md:grid grid-cols-12');
        expect(posUI).toContain('flex flex-col gap-2.5 px-3 py-3.5 md:grid md:grid-cols-12');
        expect(posUI).toContain('mobileTotalFinalDisplay');
        expect(posUI).toContain('mobileTotalItemsBadge');
    });

    test('provides a sticky mobile checkout summary bar and iOS-friendly numeric inputs', () => {
        expect(posHtml).toContain('id="mobileCheckoutBar"');
        expect(posHtml).toContain('id="posCheckoutAside"');
        expect(posHtml).toContain('id="posAsideCheckoutFooter"');
        expect(posHtml).toContain('hidden lg:flex p-3.5 sm:p-4');
        expect(posHtml).toContain('id="amountReceived"');
        expect(posHtml).toContain('inputmode="numeric"');
        expect(posController).toContain('window.scrollToPOSCheckout');
        expect(posController).toContain('window.triggerCheckoutFromMobile');
        expect(posController).toContain('whitespace-nowrap shrink-0');
    });

    test('prevents POS header from overflowing narrow iPhone viewports', () => {
        expect(layoutJs).toContain('min-h-14 flex items-center justify-between gap-2 px-2.5 sm:px-4');
        expect(layoutJs).toContain('id="posActiveShiftName" class="text-blue-400 truncate"');
        expect(layoutJs).toContain('id="posTime" class="hidden sm:inline');
    });
});
