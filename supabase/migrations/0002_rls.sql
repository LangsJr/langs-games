-- Langs Games — 0002_rls.sql
-- Row Level Security untuk semua tabel (PRD Bab 9.3).
-- Katalog (games, products) terbaca publik hanya yang aktif; tulis hanya admin.
-- Orders & payments: TIDAK ada akses langsung dari browser; semua baca/tulis
-- lewat Vercel Functions (service_role). Status order publik dibaca lewat
-- server function dengan token invoice — bukan lewat RLS client.
-- service_role tidak pernah ada di frontend.

ALTER TABLE public.games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Helper: cek apakah user adalah admin (peran disimpan di app_metadata)
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = auth.uid()
      AND (raw_app_meta_data ->> 'role' = 'admin')
  );
$$;

-- Katalog dibaca publik (hanya yang aktif); tulis hanya admin
CREATE POLICY "Katalog game dibaca publik" ON public.games
  FOR SELECT USING (is_active = true);
CREATE POLICY "Admin kelola game" ON public.games
  FOR ALL USING (public.is_admin());
CREATE POLICY "Produk dibaca publik" ON public.products
  FOR SELECT USING (is_active = true);
CREATE POLICY "Admin kelola produk" ON public.products
  FOR ALL USING (public.is_admin());

-- Orders & payments: hanya admin yang boleh membaca lewat client bila diperlukan.
CREATE POLICY "Admin baca orders" ON public.orders
  FOR SELECT USING (public.is_admin());
CREATE POLICY "Admin baca payments" ON public.payments
  FOR SELECT USING (public.is_admin());
CREATE POLICY "Admin baca settings" ON public.admin_settings
  FOR ALL USING (public.is_admin());
CREATE POLICY "Admin baca audit logs" ON public.audit_logs
  FOR SELECT USING (public.is_admin());

-- Storage: bucket 'game-logos' dibuat lewat dashboard Supabase:
-- bucket public read, write policy admin-only.
-- (Tidak dibuat lewat migrasi SQL agar tidak gagal bila bucket sudah ada.)
