import { supabase } from './supabase-client.js';
import { getUser, signOut, showToast, escapeHtml } from './main.js';

let usersList = [];

function getLocalDemoAdminData() {
  const session = JSON.parse(localStorage.getItem('taplink-demo-session') || 'null');
  const emailKey = session?.email ? `taplink-cards-${String(session.email).trim().toLowerCase()}` : 'taplink-cards';
  const cards = JSON.parse(localStorage.getItem(emailKey) || localStorage.getItem('taplink-cards') || '[]');
  const card = cards[0] || null;
  const now = new Date().toISOString();

  return {
    total_users: 1,
    total_cards: card ? 1 : 0,
    users_list: [{
      id: '00000000-0000-4000-8000-000000000001',
      email: 'mihiretabbedilu@gmail.com',
      created_at: now,
      has_card: Boolean(card),
      card_id: card?.id || null,
      card_name: card?.name || null
    }]
  };
}

// ── Auth Guard & Init ──────────────────────────────────────
async function initAdmin() {
  const user = await getUser();
  
  if (!user || user.email !== 'mihiretabbedilu@gmail.com') {
    // Show access denied screen
    document.getElementById('deniedScreen').style.display = 'flex';
    return;
  }

  // Authorized Admin — display dashboard
  document.getElementById('adminLayout').style.display = 'flex';
  
  // Set details in sidebar
  document.getElementById('sidebarUserName').textContent = user.user_metadata?.full_name || 'Admin';
  const av = document.getElementById('sidebarAvatar');
  if (av) av.textContent = user.email[0].toUpperCase();

  // Load telemetry data
  await loadAdminStats();
  await loadExporterAdminData();
}

// ── Load Stats via secure RPC ─────────────────────────────
async function loadAdminStats() {
  const tableBody = document.getElementById('usersTableBody');
  
  try {
    const localDemoSession = JSON.parse(localStorage.getItem('taplink-demo-session') || 'null');
    const localAdmin = localDemoSession?.email === 'mihiretabbedilu@gmail.com';
    let data;

    if (localAdmin) {
      data = getLocalDemoAdminData();
    } else {
      const { data: rpcData, error } = await supabase.rpc('get_admin_dashboard_data');
      if (error) throw error;
      data = rpcData;
    }

    const totalUsers = data.total_users || 0;
    const totalCards = data.total_cards || 0;
    const conversion = totalUsers > 0 ? Math.round((totalCards / totalUsers) * 100) : 0;

    // Update stat cards
    document.getElementById('statTotalUsers').textContent = totalUsers;
    document.getElementById('statTotalCards').textContent = totalCards;
    document.getElementById('statConversion').textContent = `${conversion}%`;

    usersList = data.users_list || [];
    renderUsersTable(usersList);

  } catch (err) {
    console.error('Failed to fetch admin stats:', err);
    showToast('Failed to load system logs', 'error');
    tableBody.innerHTML = `
      <tr>
        <td colspan="5" style="text-align:center; color:var(--clr-danger)">
          Error querying database. Ensure you ran the get_admin_dashboard_data SQL migrations in Supabase.
        </td>
      </tr>
    `;
  }
}

async function loadExporterAdminData() {
  const exporterBody = document.getElementById('exporterAdminTable');
  const certificateBody = document.getElementById('certificateAdminTable');
  try {
    const { data, error } = await supabase.rpc('get_exporter_admin_data');
    if (error) throw error;

    const exporters = data?.exporters || [];
    exporterBody.innerHTML = exporters.length
      ? exporters.map(exporter => {
          const suspended = Boolean(exporter.suspended_at);
          const status = suspended ? 'Suspended' : exporter.is_published ? 'Published' : 'Draft';
          return `
            <tr>
              <td style="font-weight:600">${escapeHtml(exporter.company_name)}</td>
              <td>${escapeHtml([exporter.city, exporter.country].filter(Boolean).join(', ') || '—')}</td>
              <td><code>/company/${escapeHtml(exporter.public_slug)}</code></td>
              <td><span class="badge-card-status ${suspended ? 'badge-card-inactive' : 'badge-card-active'}">${status}</span></td>
              <td><button type="button" class="btn ${suspended ? 'btn-primary' : 'btn-danger'} btn-sm suspend-exporter-btn" data-exporter-id="${exporter.id}" data-suspended="${suspended ? 'true' : 'false'}">${suspended ? 'Restore' : 'Suspend'}</button></td>
            </tr>`;
        }).join('')
      : '<tr><td colspan="5" style="text-align:center">No exporter profiles found.</td></tr>';

    const certificates = data?.certificates || [];
    certificateBody.innerHTML = certificates.length
      ? certificates.map(certificate => {
          const status = certificate.verification_status;
          return `
            <tr>
              <td>${escapeHtml(certificate.company_name)}</td>
              <td>${escapeHtml(certificate.certification_name)}</td>
              <td>${certificate.document_url ? `<a href="${escapeHtml(certificate.document_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm">View</a>` : '—'}</td>
              <td><span class="badge-card-status ${status === 'verified' ? 'badge-card-active' : 'badge-card-inactive'}">${status}</span></td>
              <td style="display:flex;gap:6px">
                ${status !== 'verified' ? `<button type="button" class="btn btn-primary btn-sm verify-certificate-btn" data-certificate-id="${certificate.id}" data-status="verified">Verify</button>` : ''}
                ${status !== 'rejected' ? `<button type="button" class="btn btn-danger btn-sm verify-certificate-btn" data-certificate-id="${certificate.id}" data-status="rejected">Reject</button>` : ''}
              </td>
            </tr>`;
        }).join('')
      : '<tr><td colspan="5" style="text-align:center">No certificates found.</td></tr>';
  } catch (error) {
    console.error('Failed to load exporter admin data:', error);
    exporterBody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--clr-danger)">Exporter data unavailable.</td></tr>';
    certificateBody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--clr-danger)">Certificate data unavailable.</td></tr>';
  }
}

document.getElementById('exporterAdminTable')?.addEventListener('click', async event => {
  const button = event.target.closest('.suspend-exporter-btn');
  if (!button) return;
  const currentlySuspended = button.dataset.suspended === 'true';
  if (!confirm(currentlySuspended ? 'Restore this exporter account?' : 'Suspend this exporter account?')) return;
  const { error } = await supabase.rpc('set_exporter_suspension', {
    p_exporter_id: button.dataset.exporterId,
    p_suspended: !currentlySuspended
  });
  if (error) showToast(error.message || 'Could not update exporter status', 'error');
  else {
    showToast(currentlySuspended ? 'Exporter restored' : 'Exporter suspended', 'success');
    await loadExporterAdminData();
  }
});

document.getElementById('certificateAdminTable')?.addEventListener('click', async event => {
  const button = event.target.closest('.verify-certificate-btn');
  if (!button) return;
  const { error } = await supabase.rpc('verify_exporter_certificate', {
    p_certificate_id: button.dataset.certificateId,
    p_status: button.dataset.status
  });
  if (error) showToast(error.message || 'Could not update certificate', 'error');
  else {
    showToast(button.dataset.status === 'verified' ? 'Certificate verified' : 'Certificate rejected', 'success');
    await loadExporterAdminData();
  }
});

// ── Render Registry Table ─────────────────────────────────
function renderUsersTable(list) {
  const tableBody = document.getElementById('usersTableBody');
  
  if (list.length === 0) {
    tableBody.innerHTML = `
      <tr>
        <td colspan="5" style="text-align:center; color:var(--clr-text-3)">No registered users found.</td>
      </tr>
    `;
    return;
  }

  tableBody.innerHTML = list.map(item => {
    const joinedDate = new Date(item.created_at).toLocaleDateString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric'
    });

    const statusBadge = item.has_card
      ? `<span class="badge-card-status badge-card-active">Active</span>`
      : `<span class="badge-card-status badge-card-inactive">None</span>`;

    const isAdmin = item.email === 'mihiretabbedilu@gmail.com';
    const viewButton = item.has_card
      ? `<a href="profile?id=${encodeURIComponent(item.card_id)}" target="_blank" class="btn btn-outline btn-sm" style="padding:4px 8px; font-size:11px">View Card</a>`
      : '';
    const deleteButton = isAdmin
      ? ''
      : `<button type="button" class="btn btn-danger btn-sm delete-user-btn" data-user-id="${escapeHtml(item.id)}" data-user-email="${escapeHtml(item.email)}" style="padding:4px 8px; font-size:11px">Delete User</button>`;

    return `
      <tr>
        <td style="font-weight:600; color:var(--clr-text)">${escapeHtml(item.email)}</td>
        <td style="font-family:monospace; font-size:12px; color:var(--clr-text-3)">${item.id}</td>
        <td>${joinedDate}</td>
        <td>${statusBadge}</td>
        <td class="flex-center gap-xs" style="flex-wrap:wrap">${viewButton}${deleteButton || (!viewButton ? '<span style="color:var(--clr-text-3); font-size:11px">—</span>' : '')}</td>
      </tr>
    `;
  }).join('');
}

// ── Search Registry Filter ────────────────────────────────
document.getElementById('adminSearchInput')?.addEventListener('input', e => {
  const query = e.target.value.toLowerCase().trim();
  const filtered = usersList.filter(u => u.email?.toLowerCase().includes(query));
  renderUsersTable(filtered);
});

// ── Delete User ────────────────────────────────────────────
document.getElementById('usersTableBody')?.addEventListener('click', async (event) => {
  const button = event.target.closest('.delete-user-btn');
  if (!button) return;

  const userId = button.dataset.userId;
  const userEmail = button.dataset.userEmail;
  if (!confirm(`Delete ${userEmail}? This permanently removes their account and card.`)) return;

  button.disabled = true;
  button.textContent = 'Deleting...';
  try {
    const localDemoSession = JSON.parse(localStorage.getItem('taplink-demo-session') || 'null');
    if (localDemoSession) {
      if (userId === localDemoSession.id) throw new Error('The demo administrator cannot be deleted');
      localStorage.removeItem('taplink-demo-session');
    } else {
      const { error } = await supabase.rpc('delete_user_account', { target_user_id: userId });
      if (error) throw error;
    }
    showToast('User deleted successfully', 'success');
    await loadAdminStats();
  } catch (err) {
    console.error('Failed to delete user:', err);
    showToast(err.message || 'Failed to delete user', 'error');
    button.disabled = false;
    button.textContent = 'Delete User';
  }
});

// ── Admin Password ─────────────────────────────────────────
document.getElementById('adminPasswordForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const currentPassword = document.getElementById('adminCurrentPassword').value;
  const password = document.getElementById('adminNewPassword').value;
  const confirmation = document.getElementById('adminConfirmPassword').value;
  const button = document.getElementById('adminPasswordBtn');

  if (password.length < 6) {
    showToast('Password must be at least 6 characters', 'error');
    return;
  }
  if (password !== confirmation) {
    showToast('Passwords do not match', 'error');
    return;
  }

  button.disabled = true;
  button.textContent = 'Updating...';
  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (!sessionData?.session?.user?.email) {
      throw new Error('Your admin session has expired. Sign in again, then retry.');
    }

    const { error: reauthError } = await supabase.auth.signInWithPassword({
      email: sessionData.session.user.email,
      password: currentPassword
    });
    if (reauthError) throw new Error('The current password is incorrect');

    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    event.currentTarget.reset();
    showToast('Admin password updated successfully. Please sign in again.', 'success');
    await supabase.auth.signOut();
    setTimeout(() => { window.location.replace('login.html'); }, 1200);
  } catch (err) {
    console.error('Admin password update failed:', err);
    showToast(err.message || 'Could not update password', 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'Update Password';
  }
});

// ── Sign Out ───────────────────────────────────────────────
document.getElementById('signOutBtn')?.addEventListener('click', () => signOut());

// ── Responsive mobile sidebar ──────────────────────────────
document.getElementById('sidebarToggle')?.addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('open');
});

function checkMobile() {
  const toggle = document.getElementById('sidebarToggle');
  if (!toggle) return;
  toggle.style.display = window.innerWidth <= 768 ? 'flex' : 'none';
}

window.addEventListener('resize', checkMobile);
checkMobile();

initAdmin();
