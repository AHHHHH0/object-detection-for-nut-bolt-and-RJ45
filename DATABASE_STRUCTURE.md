# Database Structure & Access Rules (Deliverable #7)

**Service:** Supabase (Managed PostgreSQL 15 + Supabase Auth)  
**Client SDK:** `@supabase/supabase-js` v2 (configured in `public/config.js` using only the public `SUPABASE_URL` and public `SUPABASE_ANON_KEY`; no database passwords or `service_role` secret keys are stored in the repository).

---

## 1. Tables & Column Definitions

### Table 1: `public.profiles`
Stores user profile metadata linked 1-to-1 with Supabase's built-in `auth.users` authentication table.
- `id` (`UUID`, Primary Key, Foreign Key -> `auth.users.id` ON DELETE CASCADE)
- `email` (`TEXT`, Unique, Not Null)
- `full_name` (`TEXT`, Not Null)
- `role` (`TEXT`, Not Null, Default `'member'`, Check: `'member'` or `'admin'`)
- `is_active` (`BOOLEAN`, Not Null, Default `TRUE`)
- `created_at` (`TIMESTAMPTZ`, Not Null, Default `NOW()`)

### Table 2: `public.detections`
Stores every inference run from single image uploads, batch uploads, built-in samples, and live webcam captures.
- `id` (`UUID`, Primary Key, Default `uuid_generate_v4()`)
- `user_id` (`UUID`, Nullable Foreign Key -> `public.profiles.id` ON DELETE SET NULL)
- `user_email` (`TEXT`, Default `'guest@local'`)
- `source_type` (`TEXT`, Not Null, Check: `'upload'`, `'batch'`, `'camera'`, `'sample'`)
- `image_name` (`TEXT`, Not Null)
- `model_id` (`TEXT`, Not Null — `'bolt'`, `'nut'`, `'rj45'`, `'hardware'`, or `'all'`)
- `model_title` (`TEXT`, Not Null)
- `confidence_threshold` (`NUMERIC(5,2)`, Not Null)
- `inference_ms` (`NUMERIC(8,2)`, Not Null — client-side ONNX execution latency in milliseconds)
- `total_objects` (`INTEGER`, Not Null)
- `bolt_count` (`INTEGER`, Not Null)
- `nut_count` (`INTEGER`, Not Null)
- `rj45_count` (`INTEGER`, Not Null)
- `avg_confidence` (`NUMERIC(5,2)`, Not Null)
- `detections_json` (`JSONB`, Not Null — array of `{ label, score, modelTitle, box }`)
- `created_at` (`TIMESTAMPTZ`, Not Null, Default `NOW()`)

### Table 3: `public.feedback`
Stores user-submitted reports of false positives, missed detections, or misclassifications linked to a detection record.
- `id` (`UUID`, Primary Key, Default `uuid_generate_v4()`)
- `detection_id` (`UUID`, Foreign Key -> `public.detections.id` ON DELETE CASCADE)
- `user_id` (`UUID`, Nullable Foreign Key -> `public.profiles.id` ON DELETE SET NULL)
- `user_email` (`TEXT`, Default `'guest@local'`)
- `image_name` (`TEXT`, Not Null)
- `model_title` (`TEXT`, Not Null)
- `feedback_type` (`TEXT`, Not Null, Check: `'false_positive'`, `'missed_detection'`, `'wrong_class'`, `'other'`)
- `expected_class` (`TEXT`, Not Null, Default `'none'`)
- `notes` (`TEXT`, Nullable)
- `status` (`TEXT`, Not Null, Default `'open'`, Check: `'open'` or `'reviewed'`)
- `created_at` (`TIMESTAMPTZ`, Not Null, Default `NOW()`)

---

## 2. Entity Relationships & Triggers
- **`auth.users` (1) -> (1) `public.profiles`:** Trigger `on_auth_user_created` executes `public.handle_new_user()` after every registration to populate `public.profiles`.
- **`public.profiles` (1) -> (N) `public.detections`:** Tracks which user ran each inference session (`ON DELETE SET NULL` preserves aggregate analytics if an account is deleted).
- **`public.detections` (1) -> (N) `public.feedback`:** Links incorrect-detection flags directly to the specific detection run (`ON DELETE CASCADE`).

---

## 3. Roles & Row-Level Security (RLS) Access Rules
Three access levels. RLS is enabled on all three tables and is the real enforcement; the UI (`public/roles.js`) mirrors it.

| Capability | Guest (not signed in) | Member | Admin |
|---|---|---|---|
| Single-image & sample detection | Yes (not saved) | Yes (saved) | Yes (saved) |
| Model Metrics / Model Info pages | Yes | Yes | Yes |
| Live camera, batch detection | No | Yes | Yes |
| Download PNG/JSON/CSV, reports | No | Yes (own data) | Yes (all data) |
| Detection history, analytics, dashboard | No | Own records only | All records |
| Report incorrect detection | No | Yes | Yes |
| Review feedback / manage users & roles | No | No | Yes |

RLS policies (see `supabase/schema.sql`):
1. **`profiles`:** `SELECT` own row or any row if admin; members may update their own row but a trigger (`protect_profile_columns`) keeps `role`, `is_active`, `email` unchangeable by non-admins; admins may update any profile.
2. **`detections`:** `SELECT`/`DELETE` own rows or all if admin; `INSERT` only with `user_id = auth.uid()` by an active account. Guests (anon key) have no policy, so they cannot read or write.
3. **`feedback`:** `SELECT` own rows or all if admin; `INSERT` only as yourself; `UPDATE` (mark reviewed) admin only.
4. **Sign-up:** trigger `handle_new_user` always creates a `member`; a `role` value in sign-up metadata is ignored. Promote the first admin with `UPDATE public.profiles SET role='admin' WHERE email='...'`.
5. **`is_admin()` / `is_active_member()`** are `SECURITY DEFINER` helpers so policies do not recurse into `profiles`.
