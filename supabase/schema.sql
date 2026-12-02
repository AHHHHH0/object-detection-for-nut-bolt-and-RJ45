-- ============================================================================
-- Supabase PostgreSQL Schema for Object Detection Website (Nut, Bolt, RJ45)
-- Roles: guest (not signed in, no DB access) | member | admin
-- Run in Supabase: Project -> SQL Editor -> New Query -> paste -> Run.
-- Safe to re-run (idempotent) and safe to run over the older "user/admin" schema.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ----------------------------------------------------------------------------
-- 1. PROFILES (1-to-1 with auth.users)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL DEFAULT 'Member',
  role TEXT NOT NULL DEFAULT 'member',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Migrate old role name 'user' -> 'member' and replace the CHECK constraint
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
UPDATE public.profiles SET role = 'member' WHERE role NOT IN ('member', 'admin');
ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT 'member';
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check CHECK (role IN ('member', 'admin'));

-- ----------------------------------------------------------------------------
-- 2. HELPER FUNCTIONS (SECURITY DEFINER avoids infinite RLS recursion on profiles)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_member()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_active = TRUE
  );
$$;

-- ----------------------------------------------------------------------------
-- 3. SIGN-UP TRIGGER: every new account is a MEMBER (role in metadata is ignored)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'full_name', ''), split_part(NEW.email, '@', 1)),
    'member'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Non-admins can never change role / is_active / email, even on their own row
CREATE OR REPLACE FUNCTION public.protect_profile_columns()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN
    NEW.role := OLD.role;
    NEW.is_active := OLD.is_active;
    NEW.email := OLD.email;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_profile_columns ON public.profiles;
CREATE TRIGGER protect_profile_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_columns();

-- ----------------------------------------------------------------------------
-- 4. DETECTIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.detections (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  user_email TEXT DEFAULT 'guest@local',
  source_type TEXT NOT NULL DEFAULT 'upload' CHECK (source_type IN ('upload', 'batch', 'camera', 'sample')),
  image_name TEXT NOT NULL,
  model_id TEXT NOT NULL,
  model_title TEXT NOT NULL,
  confidence_threshold NUMERIC(5,2) NOT NULL DEFAULT 25.00,
  inference_ms NUMERIC(8,2) NOT NULL DEFAULT 0.00,
  total_objects INTEGER NOT NULL DEFAULT 0,
  bolt_count INTEGER NOT NULL DEFAULT 0,
  nut_count INTEGER NOT NULL DEFAULT 0,
  rj45_count INTEGER NOT NULL DEFAULT 0,
  avg_confidence NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  detections_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_detections_created_at ON public.detections(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_detections_model_id ON public.detections(model_id);
CREATE INDEX IF NOT EXISTS idx_detections_user_id ON public.detections(user_id);

-- ----------------------------------------------------------------------------
-- 5. FEEDBACK
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.feedback (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  detection_id UUID REFERENCES public.detections(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  user_email TEXT DEFAULT 'guest@local',
  image_name TEXT NOT NULL,
  model_title TEXT NOT NULL,
  feedback_type TEXT NOT NULL CHECK (feedback_type IN ('false_positive', 'missed_detection', 'wrong_class', 'other')),
  expected_class TEXT NOT NULL DEFAULT 'none',
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON public.feedback(created_at DESC);

-- ----------------------------------------------------------------------------
-- 6. ROW-LEVEL SECURITY
--    guest  = anon key, not signed in  -> no access to any table
--    member = own rows only
--    admin  = all rows
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedback   ENABLE ROW LEVEL SECURITY;

-- Remove the older, too-permissive policies if they exist
DROP POLICY IF EXISTS "Profiles viewable by everyone" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Admins can manage all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Detections viewable by everyone" ON public.detections;
DROP POLICY IF EXISTS "Anyone can insert detections" ON public.detections;
DROP POLICY IF EXISTS "Owner or admin can delete detections" ON public.detections;
DROP POLICY IF EXISTS "Feedback viewable by everyone" ON public.feedback;
DROP POLICY IF EXISTS "Anyone can submit feedback" ON public.feedback;
DROP POLICY IF EXISTS "Admins can update feedback" ON public.feedback;

-- profiles
CREATE POLICY "profiles_select_own_or_admin" ON public.profiles FOR SELECT TO authenticated
  USING (auth.uid() = id OR public.is_admin());
CREATE POLICY "profiles_update_own_name" ON public.profiles FOR UPDATE TO authenticated
  USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
CREATE POLICY "profiles_admin_update_all" ON public.profiles FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- detections
CREATE POLICY "detections_select_own_or_admin" ON public.detections FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());
CREATE POLICY "detections_insert_own" ON public.detections FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_active_member());
CREATE POLICY "detections_delete_own_or_admin" ON public.detections FOR DELETE TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());

-- feedback
CREATE POLICY "feedback_select_own_or_admin" ON public.feedback FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());
CREATE POLICY "feedback_insert_own" ON public.feedback FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_active_member());
CREATE POLICY "feedback_admin_update" ON public.feedback FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 7. CREATE YOUR FIRST ADMIN (run once after you have registered on the site)
-- ----------------------------------------------------------------------------
-- UPDATE public.profiles SET role = 'admin' WHERE email = 'your-email@example.com';
