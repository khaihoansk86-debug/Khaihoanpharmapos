// js/core/supabase.js
// -------------------------------------------------------
// Cấu hình kết nối Supabase
//
// ⚠️  PRODUCTION: Đặt giá trị này vào Vercel Environment Variables
//     - SUPABASE_URL
//     - SUPABASE_ANON_KEY
//
// 🛠️  LOCAL DEV: Tạo file js/core/config.local.js (đã gitignore)
//     với nội dung:
//         export const LOCAL_SUPABASE_URL = 'https://xxx.supabase.co';
//         export const LOCAL_SUPABASE_ANON_KEY = 'sb_publishable_xxx';
// -------------------------------------------------------
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

// Giá trị này được Vercel inject lúc build (nếu dùng framework).
// Với static HTML deploy, để trực tiếp ở đây — anon key của Supabase
// được thiết kế để public, bảo mật nằm ở Row Level Security (RLS).
const SUPABASE_URL      = 'https://supa-pharmapos.khaihoanderma.com';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzk2ODYzMjM2LCJleHAiOjIxMTIyMjMyMzZ9.kPdVdFIDFPQbM8osv_X_y_CNOmo3xAVu4k73TIm7qWc';

let supabaseClient = null;

if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    try {
        supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    } catch (error) {
        console.error('Lỗi khởi tạo Supabase:', error);
    }
}

export { supabaseClient, SUPABASE_URL, SUPABASE_ANON_KEY };
