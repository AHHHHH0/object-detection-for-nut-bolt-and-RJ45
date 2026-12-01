-- ============================================================================
-- Supabase PostgreSQL Schema for Object Detection Website (Nut, Bolt, RJ45)
-- Student: Kurt Benedict B. Donadio | DCPET 3-3
-- Run this script inside the Supabase SQL Editor (Project -> SQL Editor -> New Query)
-- ============================================================================

-- Enable UUID generation extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ----------------------------------------------------------------------------
-- 1. PROFILES TABLE (Extends Supabase auth.users for User Management)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL DEFAULT 'Student User',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Automatically create a profile row whenever a new user signs up via Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'role', 'user')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 2. DETECTIONS TABLE (Stores Single Upload, Batch, and Live Camera Results)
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
-- 3. FEEDBACK TABLE (Stores Incorrect Detection / False Positive Reports)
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
-- 4. ROW-LEVEL SECURITY (RLS) ACCESS POLICIES
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;

-- Profiles: Authenticated users can view all profiles; users can update own profile; admins can update any profile
CREATE POLICY "Profiles viewable by everyone"
  ON public.profiles FOR SELECT
  USING (TRUE);

CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id);

CREATE POLICY "Admins can manage all profiles"
  ON public.profiles FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

-- Detections: Public read for dashboard/analytics; anyone (authenticated or guest demo) can insert; owner or admin can delete
CREATE POLICY "Detections viewable by everyone"
  ON public.detections FOR SELECT
  USING (TRUE);

CREATE POLICY "Anyone can insert detections"
  ON public.detections FOR INSERT
  WITH CHECK (TRUE);

CREATE POLICY "Owner or admin can delete detections"
  ON public.detections FOR DELETE
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

-- Feedback: Public read; anyone can submit feedback; admins can update status
CREATE POLICY "Feedback viewable by everyone"
  ON public.feedback FOR SELECT
  USING (TRUE);

CREATE POLICY "Anyone can submit feedback"
  ON public.feedback FOR INSERT
  WITH CHECK (TRUE);

CREATE POLICY "Admins can update feedback"
  ON public.feedback FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );
