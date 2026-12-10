// js/components/layout.js
import { supabaseClient } from '../core/supabase.js';
import {
    authenticateEmployee
} from '../features/auth/employeeAuthenticationService.js';
import {
    verifyAuthenticatedEmployeeSession
} from '../features/auth/employeeAuthSessionGuard.js';
import {
    clearShiftSwitchOverride,
    promptForActiveShiftEmployee,
    resolveActiveShiftNow,
    shouldEnforceShiftAccount,
    sortEmployeesForShiftSwitch,
    syncShiftSwitchOverrideForSession
} from '../features/auth/shiftSessionGuard.js';
import { fetchEmployeeAccountDirectory } from '../features/employees/employeeDirectoryService.js';
/**
 * Khởi tạo Layout cho trang
 * @param {'admin'|'pos'} pageType
 * @param {'products'|'invoices'|'inventory'|'employees'|'customers'|'suppliers'|'overview'|'zalo'} activeTab
 */
export async function initLayout(pageType = 'admin', activeTab = 'products') {
    const user = await verifyAuthenticatedEmployeeSession(supabaseClient);
    if (!user && !window.location.href.includes('login.html')) {
        window.location.replace('login.html');
        return false;
    }

    // Inject phong cách Robot Minimalist & Glassmorphism
    const styleId = 'robot-minimalist-styles';
    if (!document.getElementById(styleId)) {
        const styleEl = document.createElement('style');
        styleEl.id = styleId;
        styleEl.textContent = `
            /* Robot Minimalist & Glassmorphism Global Styles */
            :root {
                --glass-bg: rgba(255, 255, 255, 0.78);
                --glass-bg-dark: rgba(2, 6, 23, 0.4);
                --glass-border: rgba(148, 163, 184, 0.45);
                --glass-border-dark: rgba(51, 65, 85, 0.5);
                --tech-glow: 0 0 15px rgba(59, 130, 246, 0.15);
                --tech-glow-emerald: 0 0 15px rgba(16, 185, 129, 0.15);
            }

            body {
                background: transparent !important;
                background-color: transparent !important;
                background-image: none !important;
                min-height: 100vh;
            }

            /* Make app-surface transparent to inherit body background */
            .app-surface {
                background: transparent !important;
            }

            /* Minimalist Outline Icons Override */
            .fa-solid, .fas {
                font-family: "Font Awesome 6 Free", "FontAwesome" !important;
                font-weight: 400 !important;
            }
            .dark body {
                background: transparent !important;
                background-color: transparent !important;
                background-image: none !important;
            }
            @keyframes flowBackground {
                0% {
                    background-position: 0% 0%, 100% 100%, 20% 10%, 80% 90%, 0px 0px;
                }
                50% {
                    background-position: 50% 80%, 30% 20%, 70% 60%, 10% 30%, 12px 12px;
                }
                100% {
                    background-position: 100% 100%, 0% 0%, 10% 80%, 90% 15%, 24px 24px;
                }
            }

            /* Glassmorphism Cards - Sync across all tabs */
            .glass-card, 
            .bg-white.rounded-2xl,
            .bg-white.rounded-xl,
            section.bg-white,
            form.bg-white,
            article.bg-white,
            div.bg-white.border {
                background: var(--glass-bg) !important;
                backdrop-filter: blur(16px) saturate(120%) !important;
                -webkit-backdrop-filter: blur(16px) saturate(120%) !important;
                border-color: var(--glass-border) !important;
                box-shadow: 0 8px 32px 0 rgba(31, 38, 135, 0.04) !important;
            }

            .dark .glass-card,
            .dark .bg-white.rounded-2xl,
            .dark .bg-white.rounded-xl,
            .dark section.bg-white,
            .dark form.bg-white,
            .dark article.bg-white,
            .dark div.bg-white.border {
                background: var(--glass-bg-dark) !important;
                backdrop-filter: blur(20px) saturate(140%) !important;
                -webkit-backdrop-filter: blur(20px) saturate(140%) !important;
                border-color: var(--glass-border-dark) !important;
                box-shadow: 0 8px 32px 0 rgba(0, 0, 0, 0.37) !important;
            }

            /* Futuristic Icons */
            i.fa-solid, i.fa-regular {
                filter: drop-shadow(0 2px 4px rgba(0,0,0,0.1));
                transition: all 0.3s ease;
            }
            .dark i.fa-solid, .dark i.fa-regular {
                filter: drop-shadow(0 0 8px rgba(255,255,255,0.15));
            }

            /* Sidebar custom override */
            aside, .sticky {
                backdrop-filter: blur(12px) !important;
                -webkit-backdrop-filter: blur(12px) !important;
            }

            /* Minimalist tech border splitters */
            .tech-border, hr, .border-b, .border-t, .divide-y > * {
                border-color: rgba(148, 163, 184, 0.3) !important;
            }
            .dark .tech-border, .dark hr, .dark .border-b, .dark .border-t, .dark .divide-y > * {
                border-color: rgba(51, 65, 85, 0.45) !important;
            }

            /* Custom modern glass inputs */
            .input, select.input, textarea.input, input[type="text"], input[type="password"], input[type="number"], select {
                background: rgba(248, 250, 252, 0.6) !important;
                backdrop-filter: blur(4px);
                border: 1px solid rgba(148, 163, 184, 0.45) !important;
                transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
            }

            .dark .input, .dark select.input, .dark textarea.input, .dark input[type="text"], .dark input[type="password"], .dark input[type="number"], .dark select {
                background: rgba(15, 23, 42, 0.6) !important;
                backdrop-filter: blur(4px);
                border: 1px solid var(--glass-border-dark) !important;
                color: #f1f5f9 !important;
            }

            .input:focus, select.input:focus, input[type="text"]:focus, input[type="password"]:focus, select:focus {
                border-color: #3b82f6 !important;
                box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.18) !important;
                transform: translateY(-1px);
            }

            /* Selectors to make slate-100 search wrappers pop and stand out beautifully in light mode */
            .bg-slate-100:has(input[type="text"]),
            .bg-slate-100:has(input[id*="Search"]),
            div.flex-1.flex.items-center.gap-3.bg-slate-100,
            div[class*="bg-slate-100"][class*="rounded-xl"]:has(input) {
                border: 1.5px solid rgba(148, 163, 184, 0.45) !important;
                background-color: rgba(255, 255, 255, 0.95) !important;
            }
            .dark .bg-slate-100:has(input[type="text"]),
            .dark .bg-slate-100:has(input[id*="Search"]),
            .dark div.flex-1.flex.items-center.gap-3.bg-slate-100,
            .dark div[class*="bg-slate-100"][class*="rounded-xl"]:has(input) {
                border: 1.5px solid var(--glass-border-dark) !important;
                background-color: rgba(15, 23, 42, 0.6) !important;
            }

            /* Tab button styling */
            .tab-button {
                transition: all 0.2s ease;
            }
            .tab-button[aria-selected="true"] {
                background: rgba(59, 130, 246, 0.1) !important;
                color: #3b82f6 !important;
                border-color: rgba(59, 130, 246, 0.3) !important;
                box-shadow: var(--tech-glow) !important;
                font-weight: 900 !important;
            }
            .dark .tab-button[aria-selected="true"] {
                background: rgba(59, 130, 246, 0.15) !important;
                color: #60a5fa !important;
                border-color: rgba(96, 165, 250, 0.4) !important;
            }

            /* Custom minimal scrollbar */
            ::-webkit-scrollbar {
                width: 6px;
                height: 6px;
            }
            ::-webkit-scrollbar-track {
                background: transparent;
            }
            ::-webkit-scrollbar-thumb {
                background: rgba(148, 163, 184, 0.3);
                border-radius: 9999px;
            }
            ::-webkit-scrollbar-thumb:hover {
                background: rgba(148, 163, 184, 0.5);
            }

            /* Tech Table Design */
            table {
                border-collapse: separate !important;
                border-spacing: 0 !important;
            }
            thead th {
                font-family: inherit;
                font-size: 12px !important;
                font-weight: 900 !important;
                letter-spacing: 0.05em !important;
                text-transform: uppercase;
                background: rgba(255, 255, 255, 0.3) !important;
                border-bottom: 2px solid rgba(148, 163, 184, 0.5) !important;
                padding-top: 10px !important;
                padding-bottom: 10px !important;
            }
            .dark thead th {
                background: rgba(2, 6, 23, 0.4) !important;
                border-bottom: 2px solid rgba(51, 65, 85, 0.7) !important;
            }
            tbody tr {
                background: transparent !important;
                transition: background-color 0.15s ease !important;
            }
            tbody tr:hover {
                background-color: rgba(255, 255, 255, 0.5) !important;
            }
            .dark tbody tr:hover {
                background-color: rgba(15, 23, 42, 0.6) !important;
            }

            /* General Table cells dividing border enhancements */
            table td {
                border-bottom: 1px solid rgba(148, 163, 184, 0.25) !important;
            }
            .dark table td {
                border-bottom: 1px solid rgba(51, 65, 85, 0.35) !important;
            }

            /* Tech diagonal capsule background styling */
            .tech-bg-container {
                position: fixed;
                top: 0;
                left: 0;
                width: 100vw;
                height: 100vh;
                pointer-events: none;
                z-index: -2;
                overflow: hidden;
                
                background-color: #f5f7fb !important;
                background-image: 
                    radial-gradient(circle at 10% 20%, rgba(59, 130, 246, 0.16) 0%, transparent 45%),
                    radial-gradient(circle at 90% 80%, rgba(16, 185, 129, 0.14) 0%, transparent 45%),
                    radial-gradient(circle at 50% 15%, rgba(139, 92, 246, 0.12) 0%, transparent 35%),
                    radial-gradient(circle at 15% 85%, rgba(244, 63, 94, 0.1) 0%, transparent 35%),
                    radial-gradient(circle, rgba(148, 163, 184, 0.18) 1px, transparent 1px) !important;
                background-size: 150% 150%, 150% 150%, 150% 150%, 150% 150%, 24px 24px !important;
                animation: flowBackground 45s ease-in-out infinite alternate !important;
                transition: background-color 0.3s ease;
            }

            .dark .tech-bg-container {
                background-color: #020617 !important;
                background-image: 
                    radial-gradient(circle at 10% 20%, rgba(56, 189, 248, 0.12) 0%, transparent 45%),
                    radial-gradient(circle at 90% 80%, rgba(52, 211, 153, 0.1) 0%, transparent 45%),
                    radial-gradient(circle at 50% 15%, rgba(167, 139, 250, 0.1) 0%, transparent 35%),
                    radial-gradient(circle at 15% 85%, rgba(251, 113, 133, 0.08) 0%, transparent 35%),
                    radial-gradient(circle, rgba(148, 163, 184, 0.1) 1px, transparent 1px) !important;
                background-size: 150% 150%, 150% 150%, 150% 150%, 150% 150%, 24px 24px !important;
            }

            .tech-capsule {
                position: absolute;
                border-radius: 9999px;
                transform: rotate(-45deg);
                filter: blur(2px);
                animation: floatDiagonal 30s linear infinite;
                transform-origin: top left;
                box-shadow: 0 0 20px rgba(255, 255, 255, 0.4);
            }

            .capsule-1 {
                width: 12px;
                height: 240px;
                top: -120px;
                left: 10%;
                background: linear-gradient(to bottom, rgba(59, 130, 246, 0.28), rgba(96, 165, 250, 0.02)) !important;
                animation-duration: 25s;
                animation-delay: 0s;
            }
            .capsule-2 {
                width: 20px;
                height: 380px;
                top: -200px;
                left: 40%;
                background: linear-gradient(to bottom, rgba(16, 185, 129, 0.24), rgba(52, 211, 153, 0.02)) !important;
                animation-duration: 38s;
                animation-delay: -8s;
            }
            .capsule-3 {
                width: 8px;
                height: 160px;
                top: -80px;
                left: 70%;
                background: linear-gradient(to bottom, rgba(139, 92, 246, 0.24), rgba(167, 139, 250, 0.02)) !important;
                animation-duration: 30s;
                animation-delay: -15s;
            }
            .capsule-4 {
                width: 24px;
                height: 480px;
                top: -240px;
                left: 25%;
                background: linear-gradient(to bottom, rgba(236, 72, 153, 0.22), rgba(244, 63, 94, 0.02)) !important;
                animation-duration: 45s;
                animation-delay: -4s;
            }
            .capsule-5 {
                width: 14px;
                height: 280px;
                top: -140px;
                left: 55%;
                background: linear-gradient(to bottom, rgba(59, 130, 246, 0.24), rgba(16, 185, 129, 0.02)) !important;
                animation-duration: 28s;
                animation-delay: -22s;
            }
            .capsule-6 {
                width: 10px;
                height: 200px;
                top: -100px;
                left: 85%;
                background: linear-gradient(to bottom, rgba(139, 92, 246, 0.24), rgba(59, 130, 246, 0.02)) !important;
                animation-duration: 34s;
                animation-delay: -10s;
            }

            .dark .capsule-1 {
                background: linear-gradient(to bottom, rgba(56, 189, 248, 0.24), rgba(56, 189, 248, 0.02)) !important;
            }
            .dark .capsule-2 {
                background: linear-gradient(to bottom, rgba(52, 211, 153, 0.2), rgba(52, 211, 153, 0.02)) !important;
            }
            .dark .capsule-3 {
                background: linear-gradient(to bottom, rgba(167, 139, 250, 0.18), rgba(167, 139, 250, 0.02)) !important;
            }
            .dark .capsule-4 {
                background: linear-gradient(to bottom, rgba(251, 113, 133, 0.18), rgba(251, 113, 133, 0.02)) !important;
            }
            .dark .capsule-5 {
                background: linear-gradient(to bottom, rgba(56, 189, 248, 0.18), rgba(52, 211, 153, 0.02)) !important;
            }
            .dark .capsule-6 {
                background: linear-gradient(to bottom, rgba(167, 139, 250, 0.18), rgba(56, 189, 248, 0.02)) !important;
            }

            @keyframes floatDiagonal {
                0% {
                    transform: translateY(-400px) translateX(-400px) rotate(-45deg);
                    opacity: 0;
                }
                15% {
                    opacity: 0.8;
                }
                85% {
                    opacity: 0.8;
                }
                100% {
                    transform: translateY(110vh) translateX(110vw) rotate(-45deg);
                    opacity: 0;
                }
            }
        `;
        document.head.appendChild(styleEl);
    }

    // Inject dynamic tech capsules background container
    if (!document.getElementById('dynamic-tech-bg')) {
        const techBg = document.createElement('div');
        techBg.id = 'dynamic-tech-bg';
        techBg.className = 'tech-bg-container';
        techBg.innerHTML = `
            <div class="tech-capsule capsule-1"></div>
            <div class="tech-capsule capsule-2"></div>
            <div class="tech-capsule capsule-3"></div>
            <div class="tech-capsule capsule-4"></div>
            <div class="tech-capsule capsule-5"></div>
            <div class="tech-capsule capsule-6"></div>
        `;
        // Insert at the beginning of body
        if (document.body) {
            document.body.insertBefore(techBg, document.body.firstChild);
        } else {
            window.addEventListener('DOMContentLoaded', () => {
                document.body.insertBefore(techBg, document.body.firstChild);
            });
        }
    }

    // Phân quyền nâng cao: Kiểm tra danh sách quyền hạn chi tiết (permissions)
    if (user) {
        let userPerms = [];
        if (Array.isArray(user.permissions) && user.permissions.length > 0) {
            userPerms = user.permissions;
        } else {
            // Fallback dựa trên role nếu chưa cấu hình quyền
            if (user.role === 'admin') {
                userPerms = [
                    'access_pos', 'access_products', 'manage_products', 'access_invoices',
                    'manage_invoices', 'access_inventory', 'manage_inventory', 'access_employees',
                    'access_payroll', 'access_overview', 'access_customers', 'access_suppliers',
                    'access_settings'
                ];
            } else if (user.role === 'manager') {
                userPerms = [
                    'access_pos', 'access_products', 'manage_products', 'access_invoices',
                    'access_inventory', 'manage_inventory', 'access_payroll', 'access_customers',
                    'access_suppliers', 'access_overview'
                ];
            } else {
                userPerms = ['access_pos', 'access_products', 'access_invoices', 'access_customers', 'access_overview'];
            }
        }

        // Luôn đảm bảo manager và staff có quyền xem Tổng quan
        if (user.role === 'admin' || user.role === 'manager' || user.role === 'staff') {
            if (!userPerms.includes('access_overview')) {
                userPerms = [...userPerms, 'access_overview'];
            }
        }

        const permissionMap = {
            'products': 'access_products',
            'invoices': 'access_invoices',
            'inventory': 'access_inventory',
            'customers': 'access_customers',
            'employees': ['access_employees', 'manage_shifts', 'access_payroll'],
            'overview': 'access_overview',
            'purchase': 'access_suppliers',
            'suppliers': 'access_suppliers',
            'settings': 'access_settings',
            'zalo': 'access_settings',
            'pos': 'access_pos',
            'logs': 'access_settings'
        };

        const requiredPerm = permissionMap[activeTab];
        const hasRequiredPerm = Array.isArray(requiredPerm)
            ? requiredPerm.some(permission => userPerms.includes(permission))
            : !requiredPerm || userPerms.includes(requiredPerm);
        const requiresAdminRole = activeTab === 'zalo';
        if (!hasRequiredPerm || (requiresAdminRole && user.role !== 'admin')) {
            alert('Tài khoản của bạn không có quyền truy cập trang này!');
            if (userPerms.includes('access_pos')) {
                window.location.href = 'pos.html';
            } else if (userPerms.includes('access_products')) {
                window.location.href = 'products.html';
            } else {
                localStorage.removeItem('pos_user');
                window.location.href = 'login.html';
            }
            return false;
        }
    }

    const headerContainer = document.getElementById('app-header');
    if (headerContainer) {
        if (pageType === 'pos') {
            headerContainer.innerHTML = renderPOSHeader();
        } else {
            headerContainer.innerHTML = renderAdminHeader(activeTab);
        }
        bindLayoutEvents();
    }

    // Kích hoạt Dark Mode
    const isDark = localStorage.getItem('darkMode') === 'true';
    if (isDark) {
        document.documentElement.classList.add('dark');
    }

    // Đăng ký Service Worker cho Offline Mode
    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/sw.js?v=20261208g')

                .then(reg => console.log('SW: Đã đăng ký thành công', reg.scope))

                .catch(err => console.log('SW: Lỗi đăng ký', err));
        });
    }

    // Hiển thị tên user trên Header
    if (user) {
        setTimeout(() => {
            const nameEl = document.getElementById('headerUserName');
            if (nameEl) nameEl.textContent = user.name;
        }, 50);
    }
    const enforceShiftAccount = shouldEnforceShiftAccount({
        pageType,
        pathname: window.location?.pathname || ''
    });
    if (enforceShiftAccount && user) {
        const runShiftAccountGuard = () => {
            promptForActiveShiftEmployee({
                client: supabaseClient,
                currentEmployeeId: user.id,
                enforce: true,
                openSwitchModal: (opts) => {
                    const existing = document.getElementById('quickUserSwitchModal');
                    if (existing && existing.dataset.mandatoryTargetId === String(opts.targetEmployeeId || '')) {
                        return;
                    }
                    return window.openQuickUserSwitchModal(opts);
                },
                onMatchedOrUnlocked: () => {
                    const existing = document.getElementById('quickUserSwitchModal');
                    if (existing && existing.dataset.mandatory === 'true') {
                        existing.remove();
                    }
                }
            }).catch(error => console.warn('[pos] Không thể kiểm tra tài khoản theo ca:', error));
        };
        setTimeout(runShiftAccountGuard, 150);
        if (!window._posShiftAccountGuardTimer) {
            window._posShiftAccountGuardTimer = setInterval(runShiftAccountGuard, 60000);
        }
    }
    return true;
}

/**
 * Render Header cho Trang Quản trị
 * Các tab có trang thật: products, invoices, inventory
 * Các tab planned: overview, purchase, partners, cashbook, reports — hiện dạng disabled
 */
export function renderAdminHeader(activeTab = 'products') {
    const isDark = localStorage.getItem('darkMode') === 'true';
    const userStr = localStorage.getItem('pos_user');
    const user = userStr ? JSON.parse(userStr) : { role: 'staff' };
    
    // Parse user permissions with fallback
    let userPerms = [];
    if (user && Array.isArray(user.permissions) && user.permissions.length > 0) {
        userPerms = user.permissions;
    } else {
        if (user.role === 'admin') {
            userPerms = [
                'access_pos', 'access_products', 'manage_products', 'access_invoices',
                'manage_invoices', 'access_inventory', 'manage_inventory', 'access_employees',
                'access_payroll', 'access_overview', 'access_customers', 'access_suppliers',
                'access_settings'
            ];
        } else if (user.role === 'manager') {
            userPerms = [
                'access_pos', 'access_products', 'manage_products', 'access_invoices',
                'access_inventory', 'manage_inventory', 'access_payroll', 'access_customers',
                'access_suppliers', 'access_overview'
            ];
        } else {
            userPerms = ['access_pos', 'access_products', 'access_invoices', 'access_customers', 'access_overview'];
        }
    }

    // Luôn đảm bảo manager và staff có quyền xem Tổng quan
    // (kể cả khi permissions lấy từ database không có sẵn quyền này)
    if (user.role === 'admin' || user.role === 'manager' || user.role === 'staff') {
        if (!userPerms.includes('access_overview')) {
            userPerms = [...userPerms, 'access_overview'];
        }
    }

    const hasPerm = (p) => {
        if (p === 'access_employees') {
            return userPerms.includes('access_employees')
                || userPerms.includes('manage_shifts')
                || userPerms.includes('access_payroll');
        }
        return userPerms.includes(p);
    };

    return `
    <header class="sticky top-0 z-[100] w-full bg-slate-950/85 dark:bg-slate-950/85 backdrop-blur-md text-white h-14 flex items-center justify-between px-4 border-b border-slate-800/80 transition-all duration-300">
        <div class="flex items-center gap-6 h-full">
            <!-- Logo -->
            <a href="${hasPerm('access_products') ? 'products.html' : 'pos.html'}" class="flex items-center gap-2 mr-4 shrink-0 group">
                <i class="fa-solid fa-house-medical text-blue-400 text-xl group-hover:text-blue-300 transition-colors"></i>
                <span class="font-black tracking-tighter uppercase text-sm hidden sm:block">Khải Hoàn</span>
            </a>

            <!-- Mobile Navigation Menu -->
            <details id="mobileNavMenu" class="lg:hidden relative h-full flex items-center ml-2">
                <summary class="flex items-center justify-center text-slate-300 hover:text-white w-9 h-9 cursor-pointer list-none rounded-lg border border-slate-800 bg-slate-900/50 transition-colors">
                    <i class="fa-solid fa-bars text-base"></i>
                </summary>
                <div class="absolute top-full left-0 mt-2 w-56 bg-slate-950/95 backdrop-blur-md border border-slate-800 rounded-2xl shadow-2xl z-[120] flex flex-col py-2 gap-1">
                    ${hasPerm('access_products') ? renderMobileTab('products', 'fa-box', 'Hàng hóa', activeTab === 'products') : ''}
                    ${hasPerm('access_invoices') ? renderMobileTab('invoices', 'fa-file-invoice-dollar', 'Hóa đơn & Sổ quỹ', activeTab === 'invoices') : ''}
                    ${hasPerm('access_inventory') ? renderMobileTab('inventory', 'fa-warehouse', 'Kho hàng', activeTab === 'inventory') : ''}
                    ${hasPerm('access_customers') ? renderMobileTab('customers', 'fa-user-group', 'Khách hàng', activeTab === 'customers') : ''}
                    ${hasPerm('access_employees') ? renderMobileTab('employees', 'fa-user-clock', 'Nhân viên', activeTab === 'employees') : ''}
                    ${hasPerm('access_overview') ? renderMobileTab('overview', 'fa-chart-pie', 'Tổng quan', activeTab === 'overview') : ''}
                    ${hasPerm('access_suppliers') ? renderMobileTab('suppliers', 'fa-truck-field', 'Nhập hàng', activeTab === 'suppliers') : ''}
                    ${hasPerm('access_settings') ? renderMobileTab('settings', 'fa-gear', 'Cài đặt', activeTab === 'settings') : ''}
                    ${user.role === 'admin' ? renderMobileTab('zalo', 'fa-comment-dots', 'Quản lý Zalo', activeTab === 'zalo') : ''}
                    ${(user.role === 'admin' || user.role === 'manager') ? renderMobileTab('logs', 'fa-clock-rotate-left', 'Nhật ký hoạt động', activeTab === 'logs') : ''}
                </div>
            </details>

            <!-- Desktop Navigation tabs -->
            <nav class="hidden lg:flex items-center h-full gap-0.5" aria-label="Menu chính">
                ${hasPerm('access_products') ? renderProductsMenu(activeTab) : ''}
                ${hasPerm('access_invoices') ? renderTab('invoices',  'fa-file-invoice-dollar','Hóa đơn & Sổ quỹ',   activeTab === 'invoices',  true) : ''}
                ${hasPerm('access_inventory') ? renderInventoryMenu(activeTab) : ''}
                ${hasPerm('access_customers') ? renderTab('customers', 'fa-user-group', 'Khách hàng', activeTab === 'customers', true) : ''}
                ${hasPerm('access_employees') ? renderTab('employees', 'fa-user-clock', 'Nhân viên', activeTab === 'employees', true) : ''}
                ${hasPerm('access_overview') ? renderTab('overview', 'fa-chart-pie', 'Tổng quan', activeTab === 'overview', true) : ''}
                ${hasPerm('access_suppliers') ? renderPurchaseMenu(activeTab) : ''}
                ${hasPerm('access_settings') ? renderTab('settings', 'fa-gear', 'Cài đặt', activeTab === 'settings', true) : ''}
                ${user.role === 'admin' ? renderTab('zalo', 'fa-comment-dots', 'Zalo', activeTab === 'zalo', true) : ''}
            </nav>
        </div>

        <div class="flex items-center gap-3">
            <!-- User Info (Auth) -->
            <div id="headerUserInfo" class="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900/60 backdrop-blur-sm text-sm font-bold border border-slate-800">
                <i class="fa-solid fa-user-circle text-slate-400"></i>
                <span id="headerUserName" class="text-slate-200">${user.name || 'User'}</span>
                <button onclick="window.openQuickUserSwitchModal()" class="ml-1.5 text-blue-400 hover:text-blue-300 transition-colors animate-pulse" title="Chuyển nhanh tài khoản">
                    <i class="fa-solid fa-arrows-rotate"></i>
                </button>
                <button onclick="window.handleLogout()" class="ml-2 text-slate-400 hover:text-red-400 transition-colors" title="Đăng xuất">
                    <i class="fa-solid fa-right-from-bracket"></i>
                </button>
            </div>

            <!-- Nhật ký hoạt động (admin & manager only) -->
            ${(user.role === 'admin' || user.role === 'manager') ? `
            <a href="logs.html"
               class="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-800/80 transition-all border border-transparent hover:border-slate-800 text-slate-300 hover:text-white ${activeTab === 'logs' ? 'bg-slate-800 text-white' : ''}"
               title="Nhật ký hoạt động"
               aria-label="Nhật ký hoạt động">
                <i class="fa-solid fa-clock-rotate-left text-sm"></i>
            </a>
            ` : ''}

            <!-- Dark mode toggle -->
            <button data-action="toggle-dark-mode"

                class="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-800/80 transition-all border border-transparent hover:border-slate-800"

                title="Chế độ tối/sáng"

                aria-label="Chuyển chế độ tối sáng">

                <i class="fa-solid ${isDark ? 'fa-sun' : 'fa-moon'} text-sm" id="darkModeIcon"></i>
            </button>

            <div class="h-6 w-px bg-slate-800"></div>

            <!-- Nút Bán hàng -->
            <a href="pos.html"
               class="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-1.5 rounded-lg text-sm font-bold transition-all shadow-lg shadow-blue-500/20 border border-blue-500/30"
               aria-label="Đến trang bán hàng">

                <i class="fa-solid fa-cash-register"></i>

                <span class="hidden sm:inline">Bán hàng</span>
            </a>

            <!-- Avatar -->
            <div class="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center border border-slate-700 overflow-hidden shrink-0" title="Quản trị viên">

                <img src="https://api.dicebear.com/7.x/avataaars/svg?seed=Felix" alt="Admin" loading="lazy">
            </div>
        </div>
    </header>
    `;
}

/**
 * Render Header tối giản cho Trang Bán hàng (POS)
 * Không có nav tab — chỉ logo, giờ thực, nút quay về quản trị, dark mode
 */
export function renderPOSHeader() {
    const isDark = localStorage.getItem('darkMode') === 'true';
    return `
    <header class="sticky top-0 z-[100] w-full bg-slate-950/85 dark:bg-slate-950/85 backdrop-blur-md text-white min-h-14 flex items-center justify-between gap-2 px-2.5 sm:px-4 pt-[env(safe-area-inset-top)] border-b border-slate-800/80 transition-all duration-300">
        <div class="flex items-center gap-2 sm:gap-3 min-w-0">
            <a href="products.html"
               class="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl bg-slate-900/60 border border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800 transition-all"
               title="Về trang quản trị"
               aria-label="Quay về trang quản trị">

                <i class="fa-solid fa-arrow-left"></i>
            </a>
            <div class="flex items-center gap-1.5 sm:gap-2 min-w-0">

                <i class="fa-solid fa-house-medical text-blue-400 shrink-0"></i>

                <h1 class="font-black text-sm sm:text-base text-white uppercase truncate">Khải Hoàn <span class="text-blue-400 text-[10px] sm:text-xs">POS</span></h1>
            </div>
        </div>

        <div class="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <a href="products.html" class="hidden sm:flex w-9 h-9 shrink-0 items-center justify-center rounded-xl bg-slate-900/60 text-slate-300 border border-slate-800 hover:text-white hover:bg-slate-800 transition-colors" title="Quản trị">

                <i class="fa-solid fa-table-columns text-sm"></i>
            </a>
            <a href="invoices.html" class="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl bg-slate-900/60 text-slate-300 border border-slate-800 hover:text-white hover:bg-slate-800 transition-colors" title="Trả hàng">

                <i class="fa-solid fa-rotate-left text-sm"></i>
            </a>
            <div id="posActiveShiftContainer" class="flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-1 bg-slate-900/60 border border-slate-800 rounded-lg text-[11px] sm:text-xs font-bold text-slate-300 max-w-[92px] sm:max-w-none">
                <span class="text-slate-500 hidden md:inline">Ca hiện tại:</span>
                <span class="text-slate-500 inline md:hidden shrink-0">Ca:</span>
                <span id="posActiveShiftName" class="text-blue-400 truncate">--</span>
            </div>
            <span id="posTime" class="hidden sm:inline text-sm font-bold text-slate-300 tabular-nums"></span>
            <button data-action="toggle-dark-mode" class="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl bg-slate-900/60 text-slate-300 border border-slate-800 hover:text-white hover:bg-slate-800 transition-colors">

                <i class="fa-solid ${isDark ? 'fa-sun' : 'fa-moon'}" id="darkModeIcon"></i>
            </button>
        </div>
    </header>
    `;
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

function renderProductsMenu(activeTab) {
    const isActive = activeTab === 'products';
    const activeClasses = 'border-blue-500 text-blue-400 bg-slate-900/60 backdrop-blur-sm shadow-inner';
    const inactiveClasses = 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/50';
    return `
    <div class="relative h-full group">
        <a href="products.html"
           class="flex items-center gap-1.5 px-3 xl:px-4 h-full text-[13px] font-bold transition-all border-b-2 ${isActive ? activeClasses : inactiveClasses}"
           ${isActive ? 'aria-current="page"' : ''}
           title="Hàng hóa">
            <i class="fa-solid fa-boxes-stacked"></i>
            <span class="hidden md:inline">Hàng hóa</span>
            <i class="fa-solid fa-chevron-down text-[10px] opacity-70 hidden md:inline"></i>
        </a>
        <div class="absolute left-0 top-full hidden group-hover:block pt-2 z-[120]">
            <div class="w-64 bg-slate-950/95 backdrop-blur-md border border-slate-800 rounded-2xl shadow-2xl overflow-hidden p-2 flex flex-col gap-1">
                <div class="px-3 py-1.5 text-[10px] font-black uppercase text-slate-500 tracking-wider">Danh mục hàng hóa</div>
                <a href="products.html#products-list" class="block px-3 py-2 text-xs font-bold text-slate-300 hover:text-white hover:bg-slate-800/40 rounded-lg transition-colors">
                    <i class="fa-solid fa-list-ul mr-1.5 opacity-70"></i> Sản phẩm thường
                </a>
                <a href="products.html#doses-list" class="block px-3 py-2 text-xs font-bold text-slate-300 hover:text-white hover:bg-slate-800/40 rounded-lg transition-colors">
                    <i class="fa-solid fa-notes-medical mr-1.5 opacity-70"></i> Thiết lập Thuốc liều
                </a>
                <a href="products.html#combos-list" class="block px-3 py-2 text-xs font-bold text-slate-300 hover:text-white hover:bg-slate-800/40 rounded-lg transition-colors">
                    <i class="fa-solid fa-layer-group mr-1.5 opacity-70"></i> Thiết lập Combo
                </a>
                <a href="products.html#categories-list" class="block px-3 py-2 text-xs font-bold text-slate-300 hover:text-white hover:bg-slate-800/40 rounded-lg transition-colors">
                    <i class="fa-solid fa-folder-tree mr-1.5 opacity-70"></i> Quản lý nhóm hàng
                </a>
                
                <a href="products.html#onetime-list" class="mt-1 p-3 rounded-xl bg-gradient-to-br from-emerald-950/60 to-teal-950/40 border border-emerald-500/20 hover:border-emerald-500/50 hover:from-emerald-900/50 hover:to-teal-900/40 text-emerald-400 hover:text-emerald-350 transition-all flex flex-col gap-1.5 group/quick">
                    <div class="flex items-center justify-between">
                        <span class="text-xs font-black flex items-center gap-1.5">
                            <i class="fa-solid fa-bolt text-emerald-400 animate-pulse group-hover/quick:scale-110 transition-transform"></i>
                            Nhập nhanh hàng 1 lần
                        </span>
                        <span class="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded-md font-black uppercase tracking-wider">Tối ưu</span>
                    </div>
                    <p class="text-[10px] text-slate-400 font-medium leading-relaxed">
                        Tự động xóa sản phẩm khỏi danh mục ngay khi bán hết.
                    </p>
                </a>
            </div>
        </div>
    </div>`;
}

function renderInventoryMenu(activeTab) {
    const isActive = activeTab === 'inventory';
    const activeClasses = 'border-blue-500 text-blue-400 bg-slate-900/60 backdrop-blur-sm shadow-inner';
    const inactiveClasses = 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/50';
    return `
    <div class="relative h-full group">
        <a href="inventory.html"
           class="flex items-center gap-1.5 px-3 xl:px-4 h-full text-[13px] font-bold transition-all border-b-2 ${isActive ? activeClasses : inactiveClasses}"
           ${isActive ? 'aria-current="page"' : ''}
           title="Tồn kho">
            <i class="fa-solid fa-warehouse"></i>
            <span class="hidden md:inline">Tồn kho</span>
            <i class="fa-solid fa-chevron-down text-[10px] opacity-70 hidden md:inline"></i>
        </a>
        <div class="absolute left-0 top-full hidden group-hover:block pt-2 z-[120]">
            <div class="w-52 bg-slate-950/90 backdrop-blur-md border border-slate-850 rounded-xl shadow-2xl overflow-hidden py-1.5">

                <a href="inventory.html" class="block px-4 py-2.5 text-xs font-bold text-slate-300 hover:text-white hover:bg-slate-800/50 transition-colors">Tồn kho hiện tại</a>

                <a href="inventory.html#receive" class="block px-4 py-2.5 text-xs font-bold text-slate-300 hover:text-white hover:bg-slate-800/50 transition-colors">Tạo phiếu nhập hàng</a>

                <a href="inventory.html#stocktake" class="block px-4 py-2.5 text-xs font-bold text-slate-300 hover:text-white hover:bg-slate-800/50 transition-colors">Tạo phiếu kiểm kê</a>
                
                <a href="inventory.html#stock-issue" class="block px-4 py-2.5 text-xs font-bold text-orange-400 hover:text-orange-300 hover:bg-slate-800/50 transition-colors border-t border-slate-900 flex items-center gap-2">
                    <i class="fa-solid fa-arrow-up-from-bracket text-orange-500"></i> Xuất nội bộ / Xuất hủy
                </a>
            </div>
        </div>
    </div>`;
}

function renderPurchaseMenu(activeTab) {
    const isActive = activeTab === 'purchase' || activeTab === 'suppliers';
    const activeClasses = 'border-blue-500 text-blue-400 bg-slate-900/60 backdrop-blur-sm shadow-inner';
    const inactiveClasses = 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/50';
    return `
    <div class="relative h-full group">
        <a href="purchase.html"
           class="flex items-center gap-1.5 px-3 xl:px-4 h-full text-[13px] font-bold transition-all border-b-2 ${isActive ? activeClasses : inactiveClasses}"
           ${isActive ? 'aria-current="page"' : ''}
           title="Mua hàng & Đối tác">
            <i class="fa-solid fa-cart-flatbed"></i>
            <span class="hidden md:inline">Mua & Đối tác</span>
            <i class="fa-solid fa-chevron-down text-[10px] opacity-70 hidden md:inline"></i>
        </a>
        <div class="absolute left-0 top-full hidden group-hover:block pt-2 z-[120]">
            <div class="w-52 bg-slate-950/90 backdrop-blur-md border border-slate-850 rounded-xl shadow-2xl overflow-hidden py-1.5">
                <a href="purchase.html#orders" class="block px-4 py-2.5 text-xs font-bold text-slate-300 hover:text-white hover:bg-slate-800/50 transition-colors flex items-center gap-2">
                    <i class="fa-solid fa-cart-shopping text-blue-500 w-4"></i> Đặt hàng
                </a>
                <a href="purchase.html#suppliers" class="block px-4 py-2.5 text-xs font-bold text-slate-300 hover:text-white hover:bg-slate-800/50 transition-colors flex items-center gap-2 border-t border-slate-900">
                    <i class="fa-solid fa-handshake text-emerald-500 w-4"></i> Nhà cung cấp
                </a>
            </div>
        </div>
    </div>`;
}

/**
 * Tab điều hướng có trang thật
 * @param {string}  id       - Tên route (không có .html), ví dụ 'products'
 * @param {string}  icon     - Font Awesome class, ví dụ 'fa-boxes-stacked'
 * @param {string}  label    - Nhãn hiển thị
 * @param {boolean} isActive - Tab hiện tại đang active
 * @param {boolean} enabled  - Tab có thể click được
 */
function renderTab(id, icon, label, isActive, enabled = true) {
    const activeClasses   = 'border-blue-500 text-blue-400 bg-slate-900/60 backdrop-blur-sm shadow-inner';
    const inactiveClasses = 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/50';
    return `
    <a href="${id}.html"
       class="flex items-center gap-1.5 px-3 xl:px-4 h-full text-[13px] font-bold transition-all border-b-2 ${isActive ? activeClasses : inactiveClasses}"
       ${isActive ? 'aria-current="page"' : ''}
       title="${label}">
        <i class="fa-solid ${icon}"></i>
        <span class="hidden md:inline">${label}</span>
    </a>`;
}

/**
 * Tab placeholder cho tính năng chưa phát triển
 * Hiển thị mờ, không click được, không tạo broken link
 */
function renderTabDisabled(icon, label) {
    return `
    <span class="flex items-center gap-1.5 px-3 xl:px-4 h-full text-[13px] font-bold border-b-2 border-transparent text-slate-600 cursor-not-allowed select-none hidden xl:flex"
          title="${label} (Sắp ra mắt)"
          aria-disabled="true">
        <i class="fa-solid ${icon}"></i>
        <span>${label}</span>
    </span>`;
}

function renderMobileTab(id, icon, label, isActive) {
    const activeClasses = 'text-blue-400 bg-slate-900/80';
    const inactiveClasses = 'text-slate-300 hover:text-white hover:bg-slate-800/50';
    return `
    <a href="${id}.html" class="flex items-center gap-3 px-4 py-2.5 mx-2 rounded-xl text-sm font-bold transition-all ${isActive ? activeClasses : inactiveClasses}">
        <i class="fa-solid ${icon} w-5 text-center"></i>
        <span>${label}</span>
    </a>`;
}

// ─── Events ───────────────────────────────────────────────────────────────────

function bindLayoutEvents() {
    document.querySelectorAll('[data-action="toggle-dark-mode"]').forEach(button => {
        button.addEventListener('click', toggleDarkMode);
    });
    
    // Đóng menu mobile khi click ra ngoài
    document.addEventListener('click', (e) => {
        const mobileMenu = document.getElementById('mobileNavMenu');
        if (mobileMenu && mobileMenu.hasAttribute('open') && !mobileMenu.contains(e.target)) {
            mobileMenu.removeAttribute('open');
        }
    });
}

function toggleDarkMode() {
    const isDark = document.documentElement.classList.toggle('dark');
    localStorage.setItem('darkMode', String(isDark));
    const icon = document.getElementById('darkModeIcon');
    if (icon) icon.className = isDark ? 'fa-solid fa-sun text-lg' : 'fa-solid fa-moon text-lg';
}

window.toggleDarkMode = toggleDarkMode;

window.handleLogout = async () => {
    try {
        await supabaseClient?.auth?.signOut();
    } catch (error) {
        console.warn('Không thể đóng phiên Supabase Auth:', error?.message || error);
    }
    clearShiftSwitchOverride();
    sessionStorage.removeItem('pos_shift_switch_prompt');
    localStorage.removeItem('pos_user');
    window.location.href = 'login.html';
};

window.openQuickUserSwitchModal = async function(options = {}) {
    let modal = document.getElementById('quickUserSwitchModal');
    if (modal) modal.remove();

    const isMandatory = options.mandatory === true;
    const currentUser = (() => {
        try { return JSON.parse(localStorage.getItem('pos_user') || 'null'); } catch { return null; }
    })();
    const shiftTimeLabel = options.activeShift
        ? `${options.activeShift.shift_name || 'Ca hiện tại'} (${String(options.activeShift.start_time || '').slice(0, 5)} - ${String(options.activeShift.end_time || '').slice(0, 5)})`
        : 'Ca hiện tại';

    modal = document.createElement('div');
    modal.id = 'quickUserSwitchModal';
    modal.dataset.mandatory = isMandatory ? 'true' : 'false';
    if (isMandatory && options.targetEmployeeId) {
        modal.dataset.mandatoryTargetId = String(options.targetEmployeeId);
    }
    modal.className = 'fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-[200] flex items-center justify-center p-4';
    modal.innerHTML = `
        <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-md p-6 shadow-2xl flex flex-col gap-4 max-h-[90vh]">
            <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 class="text-base font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2">
                    <i class="fa-solid ${isMandatory ? 'fa-lock text-rose-500' : 'fa-users text-blue-500'}"></i> ${isMandatory ? 'Bắt buộc đổi tài khoản ca' : 'Chuyển tài khoản nhanh'}
                </h3>
                ${isMandatory ? '' : `
                <button id="btnCloseQuickSwitchModal" onclick="document.getElementById('quickUserSwitchModal').remove()" class="text-slate-400 hover:text-slate-200 transition-colors">
                    <i class="fa-solid fa-xmark text-lg"></i>
                </button>`}
            </div>
            ${isMandatory ? `
            <div class="rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs font-bold text-amber-800 dark:text-amber-200 leading-relaxed">
                Lịch trực <strong>${shiftTimeLabel}</strong> đang mở. Chọn đúng tài khoản người trực ca hoặc <strong>nhân viên khác trong chi nhánh làm thay đột xuất</strong> rồi nhập mật khẩu để mở khóa thao tác.
            </div>` : ''}
            
            <div id="quickUserList" class="flex flex-col gap-2 overflow-y-auto pr-1 py-1 max-h-[40vh]">
                <div class="text-center py-4 text-slate-400">
                    <i class="fa-solid fa-circle-notch fa-spin text-xl mr-2 text-blue-500"></i> Đang tải danh sách nhân viên...
                </div>
            </div>

            <div id="quickUserPasswordArea" class="hidden flex flex-col gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
                <p class="text-xs text-slate-500 dark:text-slate-400 font-bold">
                    Nhập mật khẩu cho <span id="quickSwitchTargetName" class="text-blue-500 dark:text-blue-400 font-black"></span>:
                </p>
                <div class="relative">
                    <input type="password" id="quickSwitchPassword" placeholder="Nhập mật khẩu..." 
                           class="w-full pl-4 pr-10 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 outline-none focus:border-blue-500 font-bold">
                    <button id="btnToggleQuickSwitchPass" class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 transition-colors">
                        <i class="fa-solid fa-eye text-sm"></i>
                    </button>
                </div>
                <div id="quickSwitchError" class="text-red-500 text-xs font-bold hidden"></div>
                <div class="flex gap-2 justify-end">
                    ${isMandatory ? '' : `<button id="btnCancelQuickSwitch" class="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">Hủy</button>`}
                    <button id="btnConfirmQuickSwitch" class="px-5 py-2 rounded-xl text-xs font-black uppercase tracking-wider bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-500/20 transition-all">
                        Xác nhận
                    </button>
                </div>
            </div>
            ${isMandatory && currentUser?.role === 'admin' ? `
            <div class="border-t border-slate-100 dark:border-slate-800 pt-3 flex flex-col gap-2">
                <button type="button" id="btnContinueWithCurrentAdmin" class="w-full py-2.5 px-4 rounded-xl text-xs font-black bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors flex items-center justify-center gap-2">
                    <i class="fa-solid fa-user-shield text-blue-500"></i> Tiếp tục dùng Admin (${currentUser.name || 'Quản trị'}) để xử lý việc
                </button>
                <div class="flex items-center justify-between text-[11px]">
                    <span class="text-slate-400 font-medium">Hoặc chỉnh lịch / kết ca trực?</span>
                    <a href="employees.html" class="font-black text-blue-600 hover:underline">Mở Quản lý Ca →</a>
                </div>
            </div>` : ''}
        </div>
    `;

    document.body.appendChild(modal);

    if (options.autoPrompt && !isMandatory) {
        const heading = modal.querySelector('h3');
        if (heading) heading.append(' — Ca hiện tại');
    }

    const userListContainer = document.getElementById('quickUserList');
    const passwordArea = document.getElementById('quickUserPasswordArea');
    const targetNameSpan = document.getElementById('quickSwitchTargetName');
    const passwordInput = document.getElementById('quickSwitchPassword');
    const errorDiv = document.getElementById('quickSwitchError');
    const btnConfirm = document.getElementById('btnConfirmQuickSwitch');
    const btnCancel = document.getElementById('btnCancelQuickSwitch');
    const btnTogglePass = document.getElementById('btnToggleQuickSwitchPass');
    const btnContinueAdmin = document.getElementById('btnContinueWithCurrentAdmin');

    if (btnContinueAdmin && currentUser?.id) {
        btnContinueAdmin.onclick = async () => {
            await syncShiftSwitchOverrideForSession(supabaseClient, currentUser, {
                activeShift: options.activeShift || null
            });
            modal.remove();
        };
    }

    let selectedEmp = null;
    let autoTargetButton = null;

    btnTogglePass.onclick = () => {
        const type = passwordInput.type === 'password' ? 'text' : 'password';
        passwordInput.type = type;
        const icon = btnTogglePass.querySelector('i');
        icon.className = type === 'password' ? 'fa-solid fa-eye text-sm' : 'fa-solid fa-eye-slash text-sm';
    };

    try {
        if (!supabaseClient) throw new Error('Supabase client is not connected.');
        const employees = await fetchEmployeeAccountDirectory(supabaseClient);

        if (!employees || employees.length === 0) {
            userListContainer.innerHTML = '<div class="text-center py-4 text-slate-500">Không có nhân viên nào hoạt động.</div>';
            return;
        }

        userListContainer.innerHTML = '';
        const orderedEmployees = sortEmployeesForShiftSwitch(employees, options.targetEmployeeId);
        orderedEmployees.forEach(emp => {
            const roleLabel = emp.role === 'admin' ? 'Quản trị viên' : (emp.role === 'manager' ? 'Quản lý' : 'Nhân viên');
            const scheduledBadge = emp.isScheduledForShift
                ? '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-black">Theo lịch trực</span>'
                : (isMandatory ? '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[10px] font-bold">Làm thay ca</span>' : '');
            const currentBadge = currentUser && String(currentUser.id) === String(emp.id)
                ? '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-slate-500/15 text-slate-500 dark:text-slate-300 text-[10px] font-bold">Đang mở</span>'
                : '';
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'flex items-center justify-between px-4 py-3 rounded-xl border border-slate-100 dark:border-slate-800/60 hover:border-blue-500/50 hover:bg-blue-50/10 dark:hover:bg-blue-950/20 text-left transition-all group';
            btn.innerHTML = `
                <div class="flex items-center gap-3">
                    <div class="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center font-black text-slate-500 dark:text-slate-400 group-hover:bg-blue-500/20 group-hover:text-blue-500 transition-colors">
                        ${emp.name.charAt(0).toUpperCase()}
                    </div>
                    <div>
                        <p class="text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center flex-wrap">${emp.name}${scheduledBadge}${currentBadge}</p>
                        <p class="text-[10px] text-slate-400 font-medium">${roleLabel}</p>
                    </div>
                </div>
                <i class="fa-solid fa-chevron-right text-xs text-slate-400 group-hover:translate-x-0.5 group-hover:text-blue-500 transition-all"></i>
            `;
            btn.onclick = () => {
                selectedEmp = emp;
                Array.from(userListContainer.children).forEach(child => child.classList.remove('border-blue-500', 'bg-blue-50/10', 'dark:bg-blue-950/20'));
                btn.classList.add('border-blue-500', 'bg-blue-50/10', 'dark:bg-blue-950/20');

                targetNameSpan.textContent = emp.name;
                passwordInput.value = '';
                errorDiv.classList.add('hidden');
                passwordArea.classList.remove('hidden');
                passwordInput.focus();
            };
            userListContainer.appendChild(btn);
            if (String(options.targetEmployeeId || '') === String(emp.id)) {
                autoTargetButton = btn;
            }
        });
        if (autoTargetButton) {
            setTimeout(() => autoTargetButton.click(), 0);
        }
    } catch (e) {
        userListContainer.innerHTML = `<div class="text-center py-4 text-red-500 text-xs font-bold">Lỗi tải nhân viên: ${e.message}</div>`;
    }

    if (btnCancel) {
        btnCancel.onclick = () => {
            passwordArea.classList.add('hidden');
            selectedEmp = null;
            Array.from(userListContainer.children).forEach(child => child.classList.remove('border-blue-500', 'bg-blue-50/10', 'dark:bg-blue-950/20'));
        };
    }

    const performSwitch = async () => {
        if (!selectedEmp) return;
        const password = passwordInput.value;
        if (!password) {
            errorDiv.textContent = 'Vui lòng nhập mật khẩu!';
            errorDiv.classList.remove('hidden');
            return;
        }

        btnConfirm.disabled = true;
        btnConfirm.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Đang xác thực...';
        errorDiv.classList.add('hidden');

        try {
            const data = await authenticateEmployee(supabaseClient, {
                username: selectedEmp.username,
                password
            });
            if (String(data.id) !== String(selectedEmp.id)) {
                throw new Error('Mật khẩu không chính xác!');
            }

            let activeShift = options.activeShift || null;
            if (!activeShift && shouldEnforceShiftAccount({ pathname: window.location?.pathname || '' })) {
                activeShift = await resolveActiveShiftNow(supabaseClient);
            }
            await syncShiftSwitchOverrideForSession(supabaseClient, data, { activeShift });

            localStorage.setItem('pos_user', JSON.stringify(data));
            window.location.reload();
        } catch (err) {
            errorDiv.textContent = err.message || 'Lỗi kết nối.';
            errorDiv.classList.remove('hidden');
            btnConfirm.disabled = false;
            btnConfirm.innerHTML = 'Xác nhận';
        }
    };

    btnConfirm.onclick = performSwitch;
    passwordInput.onkeydown = (e) => {
        if (e.key === 'Enter') performSwitch();
    };
};
