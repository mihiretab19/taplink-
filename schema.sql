-- ============================================================
-- TAPLINK — PRODUCTION DATABASE SCHEMA & SECURITY POLICIES
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Create cards table
CREATE TABLE IF NOT EXISTS public.cards (
    id TEXT PRIMARY KEY,
    user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    card_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enforce one card per account at DB level (belt-and-suspenders with frontend checks)
ALTER TABLE public.cards DROP CONSTRAINT IF EXISTS cards_user_id_unique;
ALTER TABLE public.cards ADD CONSTRAINT cards_user_id_unique UNIQUE (user_id);


-- 2. Enable Row Level Security (RLS)
ALTER TABLE public.cards ENABLE ROW LEVEL SECURITY;

-- 3. Create RLS Policies for cards table
-- Drop any old versions to ensure clean replacement
DROP POLICY IF EXISTS "Users can create their own cards" ON public.cards;
DROP POLICY IF EXISTS "Users can update their own cards" ON public.cards;
DROP POLICY IF EXISTS "Users can delete their own cards" ON public.cards;
DROP POLICY IF EXISTS "Cards are viewable by everyone" ON public.cards;
DROP POLICY IF EXISTS "cards_public_select" ON public.cards;
DROP POLICY IF EXISTS "cards_owner_insert" ON public.cards;
DROP POLICY IF EXISTS "cards_owner_update" ON public.cards;
DROP POLICY IF EXISTS "cards_owner_delete" ON public.cards;

-- SELECT: Anyone (even anonymous/non-logged-in visitors) can view a profile card by ID
CREATE POLICY "cards_public_select"
    ON public.cards
    FOR SELECT
    USING (true);

-- INSERT: Logged-in users can only insert cards where user_id matches their authenticated UID
CREATE POLICY "cards_owner_insert"
    ON public.cards
    FOR INSERT
    WITH CHECK (auth.uid() = user_id);

-- UPDATE: Logged-in users can only update cards they own, and they cannot transfer ownership (WITH CHECK matches USING)
CREATE POLICY "cards_owner_update"
    ON public.cards
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- DELETE: Logged-in users can only delete cards they own
CREATE POLICY "cards_owner_delete"
    ON public.cards
    FOR DELETE
    USING (auth.uid() = user_id);

-- 4. Performance Indexes (Highly recommended for production scale)
CREATE INDEX IF NOT EXISTS idx_cards_user_id ON public.cards(user_id);
CREATE INDEX IF NOT EXISTS idx_cards_created_at ON public.cards(created_at DESC);

-- 5. Create trigger to automatically update updated_at timestamp
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_updated_at ON public.cards;
CREATE TRIGGER set_updated_at
    BEFORE UPDATE ON public.cards
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- 6. Storage Bucket RLS Policies (For profile picture / banner uploads)
-- Execute this once you create the 'avatars' storage bucket in Supabase Dashboard.
/*
-- Make sure the bucket is created, then allow public reading of items:
CREATE POLICY "avatars_public_read"
    ON storage.objects FOR SELECT
    USING (bucket_id = 'avatars');

-- Allow authenticated users to upload files only to their own subfolders (e.g. avatars/{auth.uid()}/...)
CREATE POLICY "avatars_owner_insert"
    ON storage.objects FOR INSERT
    WITH CHECK (
        bucket_id = 'avatars'
        AND auth.uid()::text = (storage.foldername(name))[1]
    );

CREATE POLICY "avatars_owner_update"
    ON storage.objects FOR UPDATE
    USING (
        bucket_id = 'avatars'
        AND auth.uid()::text = (storage.foldername(name))[1]
    )
    WITH CHECK (
        bucket_id = 'avatars'
        AND auth.uid()::text = (storage.foldername(name))[1]
    );

CREATE POLICY "avatars_owner_delete"
    ON storage.objects FOR DELETE
    USING (
        bucket_id = 'avatars'
        AND auth.uid()::text = (storage.foldername(name))[1]
    );
*/

-- 7. Admin Dashboard SQL Functions
-- Run this in your Supabase SQL Editor to enable admin reports securely.
CREATE OR REPLACE FUNCTION public.get_admin_dashboard_data()
RETURNS json
SECURITY DEFINER
AS $$
DECLARE
  caller_email text;
  result json;
BEGIN
  -- Get user email from the JWT
  caller_email := auth.jwt() ->> 'email';
  
  -- Strict email check (replace with your admin email if needed)
  IF caller_email = 'mihiretabbedilu@gmail.com' THEN
    result := json_build_object(
      'total_users', (SELECT count(*) FROM auth.users),
      'total_cards', (SELECT count(*) FROM public.cards),
      'users_list', (
         SELECT json_agg(u_data) FROM (
           SELECT 
             u.id,
             u.email,
             u.created_at,
             c.id IS NOT NULL AS has_card,
             c.id AS card_id,
             c.card_data->>'name' AS card_name
           FROM auth.users u
           LEFT JOIN public.cards c ON u.id = c.user_id
           ORDER BY u.created_at DESC
         ) u_data
      )
    );
    RETURN result;
  ELSE
    RAISE EXCEPTION 'Access denied. Only mihiretabbedilu@gmail.com can access the admin panel.';
  END IF;
END;
$$ LANGUAGE plpgsql;

-- 8. Secure Admin User Deletion Function
-- run this in Supabase SQL Editor. The caller email check prevents
-- users other than the configured administrator from deleting accounts.
CREATE OR REPLACE FUNCTION public.delete_user_account(target_user_id uuid)
RETURNS void
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF (auth.jwt() ->> 'email') <> 'mihiretabbedilu@gmail.com' THEN
    RAISE EXCEPTION 'Access denied.';
  END IF;

  IF target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'The administrator account cannot delete itself.';
  END IF;

  DELETE FROM public.cards WHERE user_id = target_user_id;
  DELETE FROM auth.users WHERE id = target_user_id;
END;
$$ LANGUAGE plpgsql;

REVOKE ALL ON FUNCTION public.delete_user_account(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_user_account(uuid) TO authenticated;

-- 9. Analytics Increment Function (Security Definer to bypass RLS for public visitors)
CREATE OR REPLACE FUNCTION public.increment_card_stat(card_id text, stat_name text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  -- Validate stat_name to prevent arbitrary jsonb key injection
  IF stat_name NOT IN ('views', 'scans', 'saves') THEN
    RAISE EXCEPTION 'Invalid stat name';
  END IF;

  UPDATE public.cards
  SET card_data = jsonb_set(
        card_data, 
        ARRAY[stat_name], 
        to_jsonb(COALESCE((card_data->>stat_name)::int, 0) + 1)
      )
  WHERE id = card_id;
END;
$$;

-- ============================================================
-- 10. Profile Type Foundation
-- Existing accounts are defaulted to personal and are never migrated.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.user_profile_settings (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    profile_type TEXT NOT NULL DEFAULT 'personal'
        CHECK (profile_type IN ('personal', 'business', 'exporter')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_profile_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profile_settings_owner_select" ON public.user_profile_settings;
DROP POLICY IF EXISTS "profile_settings_owner_insert" ON public.user_profile_settings;
DROP POLICY IF EXISTS "profile_settings_owner_update" ON public.user_profile_settings;

CREATE POLICY "profile_settings_owner_select"
    ON public.user_profile_settings
    FOR SELECT
    USING (auth.uid() = user_id);

CREATE POLICY "profile_settings_owner_insert"
    ON public.user_profile_settings
    FOR INSERT
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "profile_settings_owner_update"
    ON public.user_profile_settings
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS set_profile_settings_updated_at ON public.user_profile_settings;
CREATE TRIGGER set_profile_settings_updated_at
    BEFORE UPDATE ON public.user_profile_settings
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_profile_setting()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.user_profile_settings (user_id, profile_type)
    VALUES (NEW.id, 'personal')
    ON CONFLICT (user_id) DO NOTHING;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_profile_setting ON auth.users;
CREATE TRIGGER on_auth_user_created_profile_setting
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_profile_setting();

-- Backfill existing accounts without changing their profile type.
INSERT INTO public.user_profile_settings (user_id, profile_type)
SELECT id, 'personal'
FROM auth.users
ON CONFLICT (user_id) DO NOTHING;

-- ============================================================
-- 11. Coffee Exporter Profile Foundation
-- ============================================================

CREATE TABLE IF NOT EXISTS public.exporter_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    public_slug TEXT UNIQUE NOT NULL,
    company_name TEXT NOT NULL,
    company_logo TEXT,
    cover_image TEXT,
    company_description TEXT,
    year_established INTEGER CHECK (year_established IS NULL OR year_established BETWEEN 1800 AND EXTRACT(YEAR FROM NOW())),
    country TEXT,
    region TEXT,
    city TEXT,
    office_address TEXT,
    company_email TEXT,
    phone_number TEXT,
    whatsapp_number TEXT,
    website TEXT,
    social_links JSONB NOT NULL DEFAULT '{}'::jsonb,
    export_license_number TEXT,
    annual_export_capacity TEXT,
    main_export_markets JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_published BOOLEAN NOT NULL DEFAULT FALSE,
    suspended_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.exporter_profiles DROP CONSTRAINT IF EXISTS exporter_profiles_user_id_unique;
ALTER TABLE public.exporter_profiles ADD CONSTRAINT exporter_profiles_user_id_unique UNIQUE (user_id);

ALTER TABLE public.exporter_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "exporter_profiles_public_select" ON public.exporter_profiles;
DROP POLICY IF EXISTS "exporter_profiles_owner_insert" ON public.exporter_profiles;
DROP POLICY IF EXISTS "exporter_profiles_owner_update" ON public.exporter_profiles;
DROP POLICY IF EXISTS "exporter_profiles_owner_delete" ON public.exporter_profiles;

CREATE POLICY "exporter_profiles_public_select"
    ON public.exporter_profiles
    FOR SELECT
    USING (
        (is_published = TRUE AND suspended_at IS NULL)
        OR auth.uid() = user_id
    );

CREATE POLICY "exporter_profiles_owner_insert"
    ON public.exporter_profiles
    FOR INSERT
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "exporter_profiles_owner_update"
    ON public.exporter_profiles
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "exporter_profiles_owner_delete"
    ON public.exporter_profiles
    FOR DELETE
    USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_exporter_profiles_user_id
    ON public.exporter_profiles(user_id);
CREATE INDEX IF NOT EXISTS idx_exporter_profiles_public_slug
    ON public.exporter_profiles(public_slug);
CREATE INDEX IF NOT EXISTS idx_exporter_profiles_published
    ON public.exporter_profiles(is_published, suspended_at);

DROP TRIGGER IF EXISTS set_exporter_profiles_updated_at ON public.exporter_profiles;
CREATE TRIGGER set_exporter_profiles_updated_at
    BEFORE UPDATE ON public.exporter_profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- ============================================================
-- 12. Coffee Products
-- ============================================================

CREATE TABLE IF NOT EXISTS public.coffee_products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exporter_id UUID NOT NULL REFERENCES public.exporter_profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    coffee_category TEXT,
    origin_country TEXT,
    region TEXT,
    zone TEXT,
    woreda TEXT,
    farm_or_station TEXT,
    variety TEXT,
    processing_method TEXT,
    grade TEXT,
    altitude_masl INTEGER,
    moisture_content NUMERIC(5,2),
    cupping_score NUMERIC(4,2),
    flavor_notes JSONB NOT NULL DEFAULT '[]'::jsonb,
    harvest_season TEXT,
    certification TEXT,
    price NUMERIC(12,2),
    currency TEXT,
    pricing_unit TEXT,
    minimum_order_quantity NUMERIC(12,2),
    available_quantity NUMERIC(12,2),
    packaging_options JSONB NOT NULL DEFAULT '[]'::jsonb,
    availability_status TEXT NOT NULL DEFAULT 'available'
        CHECK (availability_status IN ('available', 'limited', 'out_of_stock', 'coming_soon')),
    shipping_information TEXT,
    public_price BOOLEAN NOT NULL DEFAULT FALSE,
    published BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.coffee_products ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.coffee_product_images (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES public.coffee_products(id) ON DELETE CASCADE,
    image_url TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.coffee_product_images ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "coffee_products_public_select" ON public.coffee_products;
DROP POLICY IF EXISTS "coffee_products_owner_all" ON public.coffee_products;
CREATE POLICY "coffee_products_public_select"
    ON public.coffee_products FOR SELECT
    USING (
        published = TRUE
        AND EXISTS (
            SELECT 1 FROM public.exporter_profiles ep
            WHERE ep.id = exporter_id
              AND ep.is_published = TRUE
              AND ep.suspended_at IS NULL
        )
    );
CREATE POLICY "coffee_products_owner_all"
    ON public.coffee_products FOR ALL
    USING (
        EXISTS (
            SELECT 1 FROM public.exporter_profiles ep
            WHERE ep.id = exporter_id AND ep.user_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.exporter_profiles ep
            WHERE ep.id = exporter_id AND ep.user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "coffee_product_images_public_select" ON public.coffee_product_images;
DROP POLICY IF EXISTS "coffee_product_images_owner_all" ON public.coffee_product_images;
CREATE POLICY "coffee_product_images_public_select"
    ON public.coffee_product_images FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.coffee_products cp
            JOIN public.exporter_profiles ep ON ep.id = cp.exporter_id
            WHERE cp.id = product_id
              AND cp.published = TRUE
              AND ep.is_published = TRUE
              AND ep.suspended_at IS NULL
        )
    );
CREATE POLICY "coffee_product_images_owner_all"
    ON public.coffee_product_images FOR ALL
    USING (
        EXISTS (
            SELECT 1 FROM public.coffee_products cp
            JOIN public.exporter_profiles ep ON ep.id = cp.exporter_id
            WHERE cp.id = product_id AND ep.user_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.coffee_products cp
            JOIN public.exporter_profiles ep ON ep.id = cp.exporter_id
            WHERE cp.id = product_id AND ep.user_id = auth.uid()
        )
    );

CREATE INDEX IF NOT EXISTS idx_coffee_products_exporter_id
    ON public.coffee_products(exporter_id);
CREATE INDEX IF NOT EXISTS idx_coffee_products_published
    ON public.coffee_products(published, availability_status);
CREATE INDEX IF NOT EXISTS idx_coffee_product_images_product_id
    ON public.coffee_product_images(product_id, sort_order);

DROP TRIGGER IF EXISTS set_coffee_products_updated_at ON public.coffee_products;
CREATE TRIGGER set_coffee_products_updated_at
    BEFORE UPDATE ON public.coffee_products
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- ============================================================
-- 13. Certifications
-- ============================================================

CREATE TABLE IF NOT EXISTS public.coffee_certifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exporter_id UUID NOT NULL REFERENCES public.exporter_profiles(id) ON DELETE CASCADE,
    product_id UUID REFERENCES public.coffee_products(id) ON DELETE SET NULL,
    certification_name TEXT NOT NULL,
    issuing_organization TEXT,
    certificate_number TEXT,
    issue_date DATE,
    expiry_date DATE,
    document_url TEXT,
    verification_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (verification_status IN ('pending', 'verified', 'rejected')),
    verified_at TIMESTAMPTZ,
    verified_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.coffee_certifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "coffee_certifications_public_select" ON public.coffee_certifications;
DROP POLICY IF EXISTS "coffee_certifications_owner_all" ON public.coffee_certifications;
CREATE POLICY "coffee_certifications_public_select"
    ON public.coffee_certifications FOR SELECT
    USING (
        verification_status = 'verified'
        AND EXISTS (
            SELECT 1 FROM public.exporter_profiles ep
            WHERE ep.id = exporter_id
              AND ep.is_published = TRUE
              AND ep.suspended_at IS NULL
        )
    );
CREATE POLICY "coffee_certifications_owner_all"
    ON public.coffee_certifications FOR ALL
    USING (
        EXISTS (
            SELECT 1 FROM public.exporter_profiles ep
            WHERE ep.id = exporter_id AND ep.user_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.exporter_profiles ep
            WHERE ep.id = exporter_id AND ep.user_id = auth.uid()
        )
    );

CREATE INDEX IF NOT EXISTS idx_coffee_certifications_exporter
    ON public.coffee_certifications(exporter_id, verification_status);

DROP TRIGGER IF EXISTS set_coffee_certifications_updated_at ON public.coffee_certifications;
CREATE TRIGGER set_coffee_certifications_updated_at
    BEFORE UPDATE ON public.coffee_certifications
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- ============================================================
-- 14. Buyer Inquiries
-- ============================================================

CREATE TABLE IF NOT EXISTS public.buyer_inquiries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exporter_id UUID NOT NULL REFERENCES public.exporter_profiles(id) ON DELETE CASCADE,
    product_id UUID REFERENCES public.coffee_products(id) ON DELETE SET NULL,
    buyer_name TEXT NOT NULL,
    company_name TEXT,
    country TEXT,
    email TEXT NOT NULL,
    phone_number TEXT,
    required_quantity NUMERIC(12,2),
    preferred_quantity_unit TEXT,
    destination_country TEXT,
    message TEXT,
    status TEXT NOT NULL DEFAULT 'new'
        CHECK (status IN ('new', 'contacted', 'negotiating', 'quoted', 'converted', 'rejected')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.buyer_inquiries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "buyer_inquiries_owner_select" ON public.buyer_inquiries;
DROP POLICY IF EXISTS "buyer_inquiries_owner_update" ON public.buyer_inquiries;
CREATE POLICY "buyer_inquiries_owner_select"
    ON public.buyer_inquiries FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.exporter_profiles ep
            WHERE ep.id = exporter_id AND ep.user_id = auth.uid()
        )
    );
CREATE POLICY "buyer_inquiries_owner_update"
    ON public.buyer_inquiries FOR UPDATE
    USING (
        EXISTS (
            SELECT 1 FROM public.exporter_profiles ep
            WHERE ep.id = exporter_id AND ep.user_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.exporter_profiles ep
            WHERE ep.id = exporter_id AND ep.user_id = auth.uid()
        )
    );

CREATE INDEX IF NOT EXISTS idx_buyer_inquiries_exporter
    ON public.buyer_inquiries(exporter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_buyer_inquiries_status
    ON public.buyer_inquiries(exporter_id, status);

DROP TRIGGER IF EXISTS set_buyer_inquiries_updated_at ON public.buyer_inquiries;
CREATE TRIGGER set_buyer_inquiries_updated_at
    BEFORE UPDATE ON public.buyer_inquiries
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- ============================================================
-- 15. Exporter Analytics
-- ============================================================

CREATE TABLE IF NOT EXISTS public.exporter_analytics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exporter_id UUID NOT NULL REFERENCES public.exporter_profiles(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL CHECK (
        event_type IN ('profile_view', 'qr_visit', 'product_view', 'buyer_inquiry')
    ),
    product_id UUID REFERENCES public.coffee_products(id) ON DELETE SET NULL,
    event_date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.exporter_analytics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "exporter_analytics_owner_select" ON public.exporter_analytics;
CREATE POLICY "exporter_analytics_owner_select"
    ON public.exporter_analytics FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.exporter_profiles ep
            WHERE ep.id = exporter_id AND ep.user_id = auth.uid()
        )
    );

CREATE INDEX IF NOT EXISTS idx_exporter_analytics_exporter_event
    ON public.exporter_analytics(exporter_id, event_type, event_date DESC);

-- ============================================================
-- 16. Public Exporter RPC Functions
-- ============================================================

CREATE OR REPLACE FUNCTION public.track_exporter_event(
    p_exporter_id UUID,
    p_event_type TEXT,
    p_product_id UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF p_event_type NOT IN ('profile_view', 'qr_visit', 'product_view', 'buyer_inquiry') THEN
        RAISE EXCEPTION 'Invalid analytics event';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.exporter_profiles
        WHERE id = p_exporter_id
          AND is_published = TRUE
          AND suspended_at IS NULL
    ) THEN
        RAISE EXCEPTION 'Exporter profile is not published';
    END IF;

    INSERT INTO public.exporter_analytics (exporter_id, event_type, product_id)
    VALUES (p_exporter_id, p_event_type, p_product_id);
END;
$$;

REVOKE ALL ON FUNCTION public.track_exporter_event(UUID, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.track_exporter_event(UUID, TEXT, UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_buyer_inquiry(
    p_exporter_id UUID,
    p_product_id UUID,
    p_buyer_name TEXT,
    p_company_name TEXT,
    p_country TEXT,
    p_email TEXT,
    p_phone_number TEXT,
    p_required_quantity NUMERIC,
    p_preferred_quantity_unit TEXT,
    p_destination_country TEXT,
    p_message TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_exporter UUID;
    v_inquiry UUID;
BEGIN
    IF char_length(btrim(COALESCE(p_buyer_name, ''))) < 2
       OR char_length(COALESCE(p_buyer_name, '')) > 120 THEN
        RAISE EXCEPTION 'Buyer name must contain 2 to 120 characters';
    END IF;
    IF char_length(COALESCE(p_email, '')) > 254
       OR p_email !~* '^[A-Z0-9.!#$%&''*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' THEN
        RAISE EXCEPTION 'A valid email address is required';
    END IF;
    IF char_length(COALESCE(p_message, '')) > 3000 THEN
        RAISE EXCEPTION 'Message is too long';
    END IF;
    IF COALESCE(p_required_quantity, 0) < 0 THEN
        RAISE EXCEPTION 'Required quantity must not be negative';
    END IF;

    SELECT id INTO v_exporter
    FROM public.exporter_profiles
    WHERE id = p_exporter_id
      AND is_published = TRUE
      AND suspended_at IS NULL;

    IF v_exporter IS NULL THEN
        RAISE EXCEPTION 'Exporter profile is not available';
    END IF;

    IF p_product_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.coffee_products
        WHERE id = p_product_id
          AND exporter_id = p_exporter_id
          AND published = TRUE
    ) THEN
        RAISE EXCEPTION 'The selected product is not available';
    END IF;

    IF (
        SELECT count(*)
        FROM public.buyer_inquiries
        WHERE exporter_id = p_exporter_id
          AND lower(email) = lower(btrim(p_email))
          AND created_at >= NOW() - INTERVAL '1 hour'
    ) >= 5 THEN
        RAISE EXCEPTION 'Too many inquiries submitted. Please try again later';
    END IF;

    INSERT INTO public.buyer_inquiries (
        exporter_id, product_id, buyer_name, company_name, country,
        email, phone_number, required_quantity, preferred_quantity_unit,
        destination_country, message
    )
    VALUES (
        p_exporter_id, p_product_id, btrim(p_buyer_name),
        nullif(btrim(COALESCE(p_company_name, '')), ''),
        nullif(btrim(COALESCE(p_country, '')), ''),
        lower(btrim(p_email)),
        nullif(btrim(COALESCE(p_phone_number, '')), ''),
        p_required_quantity,
        nullif(btrim(COALESCE(p_preferred_quantity_unit, '')), ''),
        nullif(btrim(COALESCE(p_destination_country, '')), ''),
        nullif(btrim(COALESCE(p_message, '')), '')
    )
    RETURNING id INTO v_inquiry;

    INSERT INTO public.exporter_analytics (exporter_id, event_type, product_id)
    VALUES (p_exporter_id, 'buyer_inquiry', p_product_id);

    RETURN v_inquiry;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_buyer_inquiry(
    UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_buyer_inquiry(
    UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT
) TO anon, authenticated;

-- ============================================================
-- 17. Admin Exporter Management RPCs
-- ============================================================

CREATE OR REPLACE FUNCTION public.get_exporter_admin_data()
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF (auth.jwt() ->> 'email') <> 'mihiretabbedilu@gmail.com' THEN
        RAISE EXCEPTION 'Access denied.';
    END IF;

    RETURN json_build_object(
        'exporters', (
            SELECT COALESCE(json_agg(e_data), '[]'::json)
            FROM (
                SELECT id, user_id, public_slug, company_name, company_email,
                       country, city, is_published, suspended_at, created_at
                FROM public.exporter_profiles
                ORDER BY created_at DESC
            ) e_data
        ),
        'certificates', (
            SELECT COALESCE(json_agg(c_data), '[]'::json)
            FROM (
                SELECT c.id, c.exporter_id, c.product_id, c.certification_name,
                       c.issuing_organization, c.certificate_number, c.issue_date,
                       c.expiry_date, c.document_url, c.verification_status,
                       c.created_at, ep.company_name
                FROM public.coffee_certifications c
                JOIN public.exporter_profiles ep ON ep.id = c.exporter_id
                ORDER BY c.created_at DESC
            ) c_data
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_exporter_admin_data() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_exporter_admin_data() TO authenticated;

CREATE OR REPLACE FUNCTION public.verify_exporter_certificate(
    p_certificate_id UUID,
    p_status TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF (auth.jwt() ->> 'email') <> 'mihiretabbedilu@gmail.com' THEN
        RAISE EXCEPTION 'Access denied.';
    END IF;
    IF p_status NOT IN ('verified', 'rejected') THEN
        RAISE EXCEPTION 'Invalid certificate status';
    END IF;

    UPDATE public.coffee_certifications
    SET verification_status = p_status,
        verified_at = CASE WHEN p_status = 'verified' THEN NOW() ELSE NULL END,
        verified_by = CASE WHEN p_status = 'verified' THEN auth.uid() ELSE NULL END,
        updated_at = NOW()
    WHERE id = p_certificate_id;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_exporter_certificate(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_exporter_certificate(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_exporter_suspension(
    p_exporter_id UUID,
    p_suspended BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF (auth.jwt() ->> 'email') <> 'mihiretabbedilu@gmail.com' THEN
        RAISE EXCEPTION 'Access denied.';
    END IF;

    UPDATE public.exporter_profiles
    SET suspended_at = CASE WHEN p_suspended THEN NOW() ELSE NULL END,
        updated_at = NOW()
    WHERE id = p_exporter_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_exporter_suspension(UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_exporter_suspension(UUID, BOOLEAN) TO authenticated;

-- ============================================================
-- 18. Supabase Storage Buckets and Policies
-- ============================================================

INSERT INTO storage.buckets (
    id,
    name,
    public,
    file_size_limit,
    allowed_mime_types
)
VALUES (
    'exporter-assets',
    'exporter-assets',
    TRUE,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

INSERT INTO storage.buckets (
    id,
    name,
    public,
    file_size_limit,
    allowed_mime_types
)
VALUES (
    'exporter-certificates',
    'exporter-certificates',
    TRUE,
    10485760,
    ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "exporter_assets_public_read" ON storage.objects;
CREATE POLICY "exporter_assets_public_read"
    ON storage.objects FOR SELECT
    USING (bucket_id = 'exporter-assets');

DROP POLICY IF EXISTS "exporter_assets_owner_insert" ON storage.objects;
CREATE POLICY "exporter_assets_owner_insert"
    ON storage.objects FOR INSERT
    WITH CHECK (
        bucket_id = 'exporter-assets'
        AND auth.uid() IS NOT NULL
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "exporter_assets_owner_update" ON storage.objects;
CREATE POLICY "exporter_assets_owner_update"
    ON storage.objects FOR UPDATE
    USING (
        bucket_id = 'exporter-assets'
        AND auth.uid() IS NOT NULL
        AND (storage.foldername(name))[1] = auth.uid()::text
    )
    WITH CHECK (
        bucket_id = 'exporter-assets'
        AND auth.uid() IS NOT NULL
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "exporter_assets_owner_delete" ON storage.objects;
CREATE POLICY "exporter_assets_owner_delete"
    ON storage.objects FOR DELETE
    USING (
        bucket_id = 'exporter-assets'
        AND auth.uid() IS NOT NULL
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "exporter_certificates_public_read" ON storage.objects;
CREATE POLICY "exporter_certificates_public_read"
    ON storage.objects FOR SELECT
    USING (bucket_id = 'exporter-certificates');

DROP POLICY IF EXISTS "exporter_certificates_owner_insert" ON storage.objects;
CREATE POLICY "exporter_certificates_owner_insert"
    ON storage.objects FOR INSERT
    WITH CHECK (
        bucket_id = 'exporter-certificates'
        AND auth.uid() IS NOT NULL
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "exporter_certificates_owner_update" ON storage.objects;
CREATE POLICY "exporter_certificates_owner_update"
    ON storage.objects FOR UPDATE
    USING (
        bucket_id = 'exporter-certificates'
        AND auth.uid() IS NOT NULL
        AND (storage.foldername(name))[1] = auth.uid()::text
    )
    WITH CHECK (
        bucket_id = 'exporter-certificates'
        AND auth.uid() IS NOT NULL
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "exporter_certificates_owner_delete" ON storage.objects;
CREATE POLICY "exporter_certificates_owner_delete"
    ON storage.objects FOR DELETE
    USING (
        bucket_id = 'exporter-certificates'
        AND auth.uid() IS NOT NULL
        AND (storage.foldername(name))[1] = auth.uid()::text
    );
