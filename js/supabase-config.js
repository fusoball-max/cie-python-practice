// ============================================================================
// Supabase 雲端設定檔（可安全提交至公開 GitHub Pages 倉庫）
// 僅使用公開 Publishable Key，所有資料存取皆受 Supabase Auth + RLS 保護。
// ============================================================================
window.CIE_SUPABASE_CONFIG = {
  url: "https://gfyegdydvnxytsvzufey.supabase.co",
  publishableKey: "sb_publishable_ffJ03iiT-c-TjFuFrOHK4A_6oETkhMt",

  // true = 啟用雲端登入門檻：登入後才從 Supabase 載入全部 1,632 題與 110 張附圖
  requireLogin: true,

  // 存放 110 張試題附圖的私有 Storage Bucket 名稱
  storageBucket: "exam-images"
};
