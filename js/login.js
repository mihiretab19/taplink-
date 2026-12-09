import { supabase } from './supabase-client.js';
import { showToast, setProfileType, getProfileType } from './main.js';
import { AUTH_REDIRECT_BASE_URL } from './config.js';

let isSignUp = false;

// Only these email domains are allowed for sign-up
const ALLOWED_DOMAINS = [
  'gmail.com',       // Google
  'icloud.com',      // Apple
  'me.com',          // Apple (legacy)
  'mac.com',         // Apple (legacy)
];

function isAllowedEmail(email) {
  const domain = email.split('@')[1]?.toLowerCase() || '';
  return ALLOWED_DOMAINS.includes(domain);
}

document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('authForm');
  const toggleBtn = document.getElementById('toggleAuthMode');
  const title = document.getElementById('authTitle');
  const sub = document.getElementById('authSub');
  const submitBtn = document.getElementById('authSubmitBtn');
  const profileTypeGroup = document.getElementById('profileTypeGroup');
  // Check if already logged in and user still exists
  supabase.auth.getUser().then(async ({ data: { user }, error }) => {
    if (user) {
      const profileType = await getProfileType();
      window.location.href = profileType === 'exporter'
        ? 'exporter-dashboard.html'
        : 'dashboard.html';
    } else {
      // Clear any stale session data from local storage
      await supabase.auth.signOut();
    }
  });

  document.getElementById('forgotPasswordLink')?.addEventListener('click', async (e) => {
    e.preventDefault();
    const emailInput = document.getElementById('email');
    const email = emailInput.value.trim();
    if (!email) {
      emailInput.focus();
      showToast('Enter your email address first', 'error');
      return;
    }

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${AUTH_REDIRECT_BASE_URL}/reset-password.html`
      });
      if (error) throw error;
      showToast('Password reset email sent. Check your inbox.', 'success');
    } catch (err) {
      console.error('Password reset request failed:', err);
      showToast(err?.message || 'Could not send password reset email', 'error');
    }
  });

  toggleBtn.addEventListener('click', (e) => {
    e.preventDefault();
    isSignUp = !isSignUp;
    
    if (isSignUp) {
      title.textContent = 'Create Account';
      sub.textContent = 'Sign up to create your digital cards';
      submitBtn.textContent = 'Sign Up';
      profileTypeGroup.style.display = 'block';
      toggleBtn.innerHTML = 'Sign In';
      toggleBtn.previousSibling.textContent = 'Already have an account? ';
    } else {
      title.textContent = 'Welcome Back';
      sub.textContent = 'Sign in to manage your digital cards';
      submitBtn.textContent = 'Sign In';
      profileTypeGroup.style.display = 'none';
      toggleBtn.innerHTML = 'Sign Up';
      toggleBtn.previousSibling.textContent = "Don't have an account? ";
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;

    if (!email || !password) {
      showToast('Please enter email and password', 'error');
      return;
    }

    if (isSignUp) {
      // Validate email format
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        showToast('Please enter a valid email address', 'error');
        return;
      }

      // Only allow Gmail and Apple email addresses
      if (!isAllowedEmail(email)) {
        showToast('Only Gmail and Apple email addresses are allowed (gmail.com, icloud.com, me.com, mac.com).', 'error');
        return;
      }
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Processing...';
    localStorage.removeItem('taplink-demo-session');

    try {
      if (isSignUp) {
        if (password.length < 6) {
          showToast('Password must be at least 6 characters long.', 'error');
          return;
        }

        const profileType = document.querySelector('input[name="profileType"]:checked')?.value || 'personal';
        if (profileType !== 'personal') {
          throw new Error('Business and Coffee Exporter profiles are coming soon.');
        }

        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { profile_type: profileType } }
        });
        if (error) throw error;

        if (data.session) {
          await setProfileType(profileType);
          showToast('Account created and signed in!', 'success');
          window.location.replace(profileType === 'exporter' ? 'exporter-dashboard.html' : 'dashboard.html');
        } else {
          const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
          if (signInError) throw signInError;
          await setProfileType(profileType);
          showToast('Account created and signed in!', 'success');
          window.location.replace(profileType === 'exporter' ? 'exporter-dashboard.html' : 'dashboard.html');
        }
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email,
          password
        });
        if (error) throw error;
        showToast('Signed in successfully!', 'success');
        window.location.replace('dashboard.html');
      }
    } catch (err) {
      // Never create a fake local session when Supabase authentication fails.
      // Doing so only looks successful while the user and card are never saved
      // in the database.
      console.error('Authentication failed:', err);
      const message = err?.message || 'Sign in failed';
      showToast(message, 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = isSignUp ? 'Sign Up' : 'Sign In';
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = isSignUp ? 'Sign Up' : 'Sign In';
    }
  });
});
