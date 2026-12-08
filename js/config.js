// ============================================================
// TAPLINK â€” CONFIGURATION
// ============================================================

// Supabase credentials â€” anon key is safe to expose publicly.
// It is protected by Row Level Security (RLS) policies.
// NEVER put the service_role key here.
export const SUPABASE_URL      = 'https://cubscjzhnwhmmqtpzmfu.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN1YnNjanpobndobW1xdHB6bWZ1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI1Nzg3NDQsImV4cCI6MjA5ODE1NDc0NH0.-mUzaNDluC4EUnCCkUi8F5oIUSAqnm_i6ok2Wzw39xw';

export const CUSTOM_DOMAIN = 'https://taplink.pro.et';
const isLocalhost = ['localhost', '127.0.0.1'].includes(window.location.hostname);

// Keep local development links local. Public links use the custom domain on production.
export const APP_BASE_URL = isLocalhost ? window.location.origin : CUSTOM_DOMAIN;
export const AUTH_REDIRECT_BASE_URL = isLocalhost ? CUSTOM_DOMAIN : CUSTOM_DOMAIN;

// Builds a canonical public profile URL for a given card ID.
// Use this everywhere instead of building URLs manually.
export const profileUrl = (cardId) =>
  `${APP_BASE_URL}/profile?id=${encodeURIComponent(cardId)}`;

export const exporterProfileUrl = publicSlug =>
  `${APP_BASE_URL}/company/${encodeURIComponent(publicSlug)}`;
