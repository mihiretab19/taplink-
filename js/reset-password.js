import { supabase } from './supabase-client.js';
import { showToast } from './main.js';

const form = document.getElementById('resetPasswordForm');
const button = document.getElementById('resetPasswordBtn');
const status = document.getElementById('resetStatus');

function showError(message) {
  status.textContent = message;
  status.style.display = 'block';
}

async function requireRecoverySession() {
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const hashError = hashParams.get('error_description') || hashParams.get('error');
  if (hashError) {
    showError(hashError.replace(/\+/g, ' '));
    button.disabled = true;
    return;
  }

  const queryParams = new URLSearchParams(window.location.search);
  const authCode = queryParams.get('code');
  if (authCode) {
    const { error } = await supabase.auth.exchangeCodeForSession(authCode);
    if (error) {
      showError(error.message || 'This password reset link is invalid or has expired. Request a new reset email.');
      button.disabled = true;
      return;
    }
  }

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    await new Promise(resolve => {
      const { data } = supabase.auth.onAuthStateChange((event, recoveredSession) => {
        if (event === 'PASSWORD_RECOVERY' || recoveredSession?.user) {
          clearTimeout(timeout);
          data.subscription.unsubscribe();
          resolve();
        }
      });
      const timeout = setTimeout(() => {
        data.subscription.unsubscribe();
        resolve();
      }, 3000);
    });
  }

  const { data: { user: recoveredUser }, error: recoveryError } = await supabase.auth.getUser();
  if (recoveryError || !recoveredUser) {
    showError('This password reset link is invalid or has expired. Request a new reset email.');
    button.disabled = true;
  }
}

requireRecoverySession();

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  status.style.display = 'none';

  const password = document.getElementById('newPassword').value;
  const confirmation = document.getElementById('confirmPassword').value;
  if (password.length < 6) {
    showError('Password must be at least 6 characters.');
    return;
  }
  if (password !== confirmation) {
    showError('Passwords do not match.');
    return;
  }

  button.disabled = true;
  button.textContent = 'Updating...';
  try {
    const { error: refreshError } = await supabase.auth.refreshSession();
    if (refreshError) throw refreshError;
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    await supabase.auth.signOut();
    showToast('Password updated. Sign in with your new password.', 'success');
    setTimeout(() => { window.location.replace('login.html'); }, 800);
  } catch (err) {
    console.error('Password update failed:', err);
    showError(err?.message || 'The password could not be updated.');
    button.disabled = false;
    button.textContent = 'Update password';
  }
});
