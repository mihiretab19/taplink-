import { supabase } from './supabase-client.js';
import { getUser, getProfileType, signOut, showToast, escapeHtml } from './main.js';
import { exporterProfileUrl } from './config.js';

let exporterProfile = null;

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const CERTIFICATE_TYPES = [...IMAGE_TYPES, 'application/pdf'];

function safeFileName(fileName) {
  return String(fileName || 'file')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(-120) || 'file';
}

async function uploadExporterFile(file, bucket, folder, allowedTypes, maxBytes) {
  if (!file) return null;
  if (!allowedTypes.includes(file.type)) {
    throw new Error(`Unsupported file type: ${file.type || 'unknown'}`);
  }
  if (file.size > maxBytes) {
    throw new Error(`File exceeds the ${Math.floor(maxBytes / (1024 * 1024))} MB limit`);
  }

  const user = await getUser();
  if (!user) throw new Error('Please sign in again.');

  const path = `${user.id}/${folder}/${Date.now()}-${safeFileName(file.name)}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    cacheControl: '3600',
    upsert: false,
    contentType: file.type
  });
  if (error) throw error;

  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return data?.publicUrl || null;
}

document.getElementById('companyLogoFile')?.addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  const input = event.target;
  input.disabled = true;
  try {
    const url = await uploadExporterFile(file, 'exporter-assets', 'company-logo', IMAGE_TYPES, 5 * 1024 * 1024);
    document.getElementById('companyLogo').value = url || '';
    showToast('Company logo uploaded', 'success');
  } catch (error) {
    input.value = '';
    showToast(error.message || 'Could not upload company logo', 'error');
  } finally {
    input.disabled = false;
  }
});

document.getElementById('coverImageFile')?.addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  const input = event.target;
  input.disabled = true;
  try {
    const url = await uploadExporterFile(file, 'exporter-assets', 'cover-image', IMAGE_TYPES, 5 * 1024 * 1024);
    document.getElementById('coverImage').value = url || '';
    showToast('Cover image uploaded', 'success');
  } catch (error) {
    input.value = '';
    showToast(error.message || 'Could not upload cover image', 'error');
  } finally {
    input.disabled = false;
  }
});

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

function setPanel(panelName) {
  document.querySelectorAll('[data-panel]').forEach(panel => {
    panel.hidden = panel.dataset.panel !== panelName;
  });
  document.querySelectorAll('[data-panel-link]').forEach(link => {
    link.classList.toggle('active', link.dataset.panelLink === panelName);
  });
  const titles = {
    overview: 'Exporter Overview',
    company: 'Company Profile',
    products: 'Coffee Products',
    inquiries: 'Buyer Inquiries',
    certifications: 'Certifications'
  };
  document.getElementById('exporterTopbarTitle').textContent = titles[panelName] || 'Exporter Dashboard';
  history.replaceState(null, '', `#${panelName}`);
}

document.querySelectorAll('[data-panel-link]').forEach(link => {
  link.addEventListener('click', event => {
    event.preventDefault();
    setPanel(link.dataset.panelLink);
  });
});

document.getElementById('sidebarToggle')?.addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('open');
});
document.getElementById('exporterSignOutBtn')?.addEventListener('click', () => signOut());

document.getElementById('closeExporterQrBtn')?.addEventListener('click', () => {
  document.getElementById('exporterQrModal').style.display = 'none';
  document.body.style.overflow = '';
});
document.getElementById('copyExporterUrlBtn')?.addEventListener('click', async () => {
  const url = document.getElementById('exporterQrUrl').textContent;
  try {
    await navigator.clipboard.writeText(url);
    showToast('Public profile link copied', 'success');
  } catch (_) {
    showToast(url, 'info');
  }
});
document.getElementById('exporterQrModal')?.addEventListener('click', event => {
  if (event.target !== event.currentTarget) return;
  event.currentTarget.style.display = 'none';
  document.body.style.overflow = '';
});

async function loadProfile(user) {
  const { data, error } = await supabase
    .from('exporter_profiles')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) throw error;
  exporterProfile = data;

  if (data) {
    const fields = {
      companyName: data.company_name,
      publicSlug: data.public_slug,
      companyDescription: data.company_description,
      companyLogo: data.company_logo,
      coverImage: data.cover_image,
      yearEstablished: data.year_established,
      country: data.country,
      region: data.region,
      city: data.city,
      officeAddress: data.office_address,
      companyEmail: data.company_email,
      phoneNumber: data.phone_number,
      whatsappNumber: data.whatsapp_number,
      website: data.website,
      exportLicense: data.export_license_number,
      annualCapacity: data.annual_export_capacity
    };
    Object.entries(fields).forEach(([id, value]) => {
      const input = document.getElementById(id);
      if (input && value !== null && value !== undefined) input.value = value;
    });
    document.getElementById('isPublished').checked = Boolean(data.is_published);
    const status = data.is_published && !data.suspended_at ? 'Published' : 'Draft';
    document.getElementById('overviewStatus').textContent = status;
    document.getElementById('overviewStatus').className = `exporter-status ${status === 'Draft' ? 'draft' : ''}`;
    document.getElementById('companyStatus').textContent = status;
    document.getElementById('companyStatus').className = `exporter-status ${status === 'Draft' ? 'draft' : ''}`;
    document.getElementById('overviewCompanyName').textContent = data.company_name || 'Set up your company profile';

    const publicLink = document.getElementById('viewPublicProfileBtn');
    const publicUrl = exporterProfileUrl(data.public_slug);
    publicLink.href = publicUrl;
    publicLink.hidden = !data.is_published || Boolean(data.suspended_at);
    const qrButton = document.getElementById('exporterQrBtn');
    qrButton.hidden = !data.is_published || Boolean(data.suspended_at);
    qrButton.onclick = () => {
      document.getElementById('exporterQrUrl').textContent = publicUrl;
      const container = document.getElementById('exporterQrContainer');
      container.innerHTML = '';
      if (typeof QRCode !== 'undefined') {
        new QRCode(container, {
          text: publicUrl,
          width: 220,
          height: 220,
          correctLevel: QRCode.CorrectLevel.H
        });
      } else {
        container.textContent = publicUrl;
      }
      document.getElementById('exporterQrModal').style.display = 'flex';
      document.body.style.overflow = 'hidden';
    };
  } else {
    document.getElementById('publicSlug').value = '';
  }
}

async function loadCounts() {
  if (!exporterProfile) return;

  const [products, inquiries, analytics] = await Promise.all([
    supabase.from('coffee_products').select('id', { count: 'exact', head: true }).eq('exporter_id', exporterProfile.id),
    supabase.from('buyer_inquiries').select('id', { count: 'exact', head: true }).eq('exporter_id', exporterProfile.id),
    supabase.from('exporter_analytics').select('id', { count: 'exact', head: true }).eq('exporter_id', exporterProfile.id).eq('event_type', 'profile_view')
  ]);
  document.getElementById('exporterProductCount').textContent = products.count || 0;
  document.getElementById('exporterInquiryCount').textContent = inquiries.count || 0;
  document.getElementById('exporterVisitCount').textContent = analytics.count || 0;

  const inquiryResult = await supabase
    .from('buyer_inquiries')
    .select('id,buyer_name,company_name,email,status,created_at,required_quantity,preferred_quantity_unit')
    .eq('exporter_id', exporterProfile.id)
    .order('created_at', { ascending: false })
    .limit(50);
  if (!inquiryResult.error && inquiryResult.data?.length) {
    document.getElementById('exporterInquiryList').innerHTML = inquiryResult.data.map(item => `
      <article style="border:1px solid var(--clr-border);border-radius:14px;padding:var(--sp-lg);margin-bottom:10px">
        <strong>${escapeHtml(item.buyer_name)}</strong>
        ${item.company_name ? `<span style="color:var(--clr-text-3)"> · ${escapeHtml(item.company_name)}</span>` : ''}
        <div style="font-size:13px;margin-top:6px">${escapeHtml(item.email)} · ${escapeHtml(item.status)}</div>
        <select class="input-field inquiry-status-select" data-inquiry-id="${item.id}" style="margin-top:10px;max-width:220px">
          ${['new','contacted','negotiating','quoted','converted','rejected'].map(status =>
            `<option value="${status}" ${status === item.status ? 'selected' : ''}>${status[0].toUpperCase() + status.slice(1)}</option>`
          ).join('')}
        </select>
      </article>
    `).join('');
    document.querySelectorAll('.inquiry-status-select').forEach(select => {
      select.addEventListener('change', async () => {
        const { error } = await supabase
          .from('buyer_inquiries')
          .update({ status: select.value })
          .eq('id', select.dataset.inquiryId);
        if (error) showToast(error.message || 'Could not update inquiry status', 'error');
        else showToast('Inquiry status updated', 'success');
      });
    });
  }

  await loadProducts();
  await loadCertificates();
}

function resetProductForm() {
  document.getElementById('coffeeProductForm').reset();
  document.getElementById('coffeeProductId').value = '';
  document.getElementById('availabilityStatus').value = 'available';
  document.getElementById('coffeeProductForm').style.display = 'none';
}

async function loadProducts() {
  if (!exporterProfile) {
    document.getElementById('exporterProductList').innerHTML =
      '<p style="color:var(--clr-text-3)">Save a company profile before adding products.</p>';
    return;
  }

  const { data, error } = await supabase
    .from('coffee_products')
    .select('*, coffee_product_images(id,image_url,sort_order)')
    .eq('exporter_id', exporterProfile.id)
    .order('created_at', { ascending: false });
  if (error) throw error;

  if (!data?.length) {
    document.getElementById('exporterProductList').innerHTML =
      '<p style="color:var(--clr-text-3)">No coffee products yet.</p>';
    return;
  }

  document.getElementById('exporterProductList').innerHTML = data.map(product => `
    <article style="border:1px solid var(--clr-border);border-radius:14px;padding:var(--sp-lg);margin-bottom:10px;display:flex;justify-content:space-between;gap:16px;align-items:center">
      <div>
        <strong>${escapeHtml(product.name)}</strong>
        <div style="font-size:13px;color:var(--clr-text-3);margin-top:5px">
          ${escapeHtml(product.origin_country || 'Origin not set')} · ${escapeHtml(product.processing_method || 'Processing not set')} · ${product.published ? 'Published' : 'Draft'}
        </div>
      </div>
      <div style="display:flex;gap:8px">
        <button type="button" class="btn btn-outline btn-sm edit-product-btn" data-product-id="${product.id}">Edit</button>
        <button type="button" class="btn btn-outline btn-sm delete-product-btn" data-product-id="${product.id}" style="color:var(--clr-danger)!important">Delete</button>
      </div>
    </article>
  `).join('');

  document.querySelectorAll('.edit-product-btn').forEach(button => {
    button.addEventListener('click', () => editProduct(data.find(product => product.id === button.dataset.productId)));
  });
  document.querySelectorAll('.delete-product-btn').forEach(button => {
    button.addEventListener('click', () => deleteProduct(button.dataset.productId));
  });

  const certificateProduct = document.getElementById('certificateProduct');
  if (certificateProduct) {
    certificateProduct.innerHTML =
      '<option value="">Company-wide certificate</option>' +
      data.map(product => `<option value="${product.id}">${escapeHtml(product.name)}</option>`).join('');
  }
}

function editProduct(product) {
  if (!product) return;
  const map = {
    coffeeProductId: product.id,
    productName: product.name,
    coffeeCategory: product.coffee_category,
    productDescription: product.description,
    productOriginCountry: product.origin_country,
    productRegion: product.region,
    productZone: product.zone,
    productWoreda: product.woreda,
    productVariety: product.variety,
    processingMethod: product.processing_method,
    productGrade: product.grade,
    altitudeMasl: product.altitude_masl,
    cuppingScore: product.cupping_score,
    productPrice: product.price,
    productCurrency: product.currency,
    pricingUnit: product.pricing_unit,
    minimumOrder: product.minimum_order_quantity,
    availableQuantity: product.available_quantity,
    harvestSeason: product.harvest_season
  };
  Object.entries(map).forEach(([id, value]) => {
    const input = document.getElementById(id);
    if (input && value !== null && value !== undefined) input.value = value;
  });
  document.getElementById('availabilityStatus').value = product.availability_status || 'available';
  document.getElementById('publicPrice').checked = Boolean(product.public_price);
  document.getElementById('publishedProduct').checked = Boolean(product.published);
  document.getElementById('productImageUrls').value = (product.coffee_product_images || [])
    .sort((a, b) => a.sort_order - b.sort_order)
    .map(image => image.image_url)
    .join('\n');
  document.getElementById('coffeeProductForm').style.display = 'block';
  document.getElementById('coffeeProductForm').scrollIntoView({ behavior: 'smooth' });
}

async function deleteProduct(productId) {
  if (!confirm('Delete this coffee product permanently?')) return;
  const { error } = await supabase.from('coffee_products').delete().eq('id', productId);
  if (error) {
    showToast(error.message || 'Failed to delete product', 'error');
    return;
  }
  showToast('Product deleted', 'success');
  await loadCounts();
}

document.getElementById('newProductBtn')?.addEventListener('click', () => {
  if (!exporterProfile) {
    showToast('Save a company profile before adding products', 'error');
    setPanel('company');
    return;
  }
  resetProductForm();
  document.getElementById('coffeeProductForm').style.display = 'block';
  document.getElementById('productName').focus();
});
document.getElementById('cancelProductBtn')?.addEventListener('click', resetProductForm);

document.getElementById('productImageFiles')?.addEventListener('change', async event => {
  const files = Array.from(event.target.files || []);
  if (!files.length) return;
  if (files.length > 10) {
    event.target.value = '';
    showToast('You can upload up to 10 product images at once', 'error');
    return;
  }
  event.target.disabled = true;
  try {
    const urls = [];
    for (const file of files) {
      const url = await uploadExporterFile(file, 'exporter-assets', 'products', IMAGE_TYPES, 5 * 1024 * 1024);
      if (url) urls.push(url);
    }
    const existing = document.getElementById('productImageUrls').value
      .split(/\r?\n/)
      .map(url => url.trim())
      .filter(Boolean);
    document.getElementById('productImageUrls').value = [...new Set([...existing, ...urls])].join('\n');
    showToast(`${urls.length} product image${urls.length === 1 ? '' : 's'} uploaded`, 'success');
  } catch (error) {
    event.target.value = '';
    showToast(error.message || 'Could not upload product images', 'error');
  } finally {
    event.target.disabled = false;
  }
});

document.getElementById('certificateDocumentFile')?.addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  event.target.disabled = true;
  try {
    const url = await uploadExporterFile(
      file,
      'exporter-certificates',
      'certificates',
      CERTIFICATE_TYPES,
      10 * 1024 * 1024
    );
    document.getElementById('certificateDocumentUrl').value = url || '';
    showToast('Certificate document uploaded', 'success');
  } catch (error) {
    event.target.value = '';
    document.getElementById('certificateDocumentUrl').value = '';
    showToast(error.message || 'Could not upload certificate document', 'error');
  } finally {
    event.target.disabled = false;
  }
});

document.getElementById('coffeeProductForm')?.addEventListener('submit', async event => {
  event.preventDefault();
  if (!exporterProfile) {
    showToast('Save a company profile first', 'error');
    return;
  }

  const button = document.getElementById('saveProductBtn');
  button.disabled = true;
  button.textContent = 'Saving...';

  const numberOrNull = id => {
    const value = document.getElementById(id).value;
    return value === '' ? null : Number(value);
  };
  const textOrNull = id => {
    const value = document.getElementById(id).value.trim();
    return value || null;
  };
  const payload = {
    exporter_id: exporterProfile.id,
    name: document.getElementById('productName').value.trim(),
    description: textOrNull('productDescription'),
    coffee_category: textOrNull('coffeeCategory'),
    origin_country: textOrNull('productOriginCountry'),
    region: textOrNull('productRegion'),
    zone: textOrNull('productZone'),
    woreda: textOrNull('productWoreda'),
    variety: textOrNull('productVariety'),
    processing_method: textOrNull('processingMethod'),
    grade: textOrNull('productGrade'),
    altitude_masl: numberOrNull('altitudeMasl'),
    cupping_score: numberOrNull('cuppingScore'),
    price: numberOrNull('productPrice'),
    currency: textOrNull('productCurrency'),
    pricing_unit: textOrNull('pricingUnit'),
    minimum_order_quantity: numberOrNull('minimumOrder'),
    available_quantity: numberOrNull('availableQuantity'),
    availability_status: document.getElementById('availabilityStatus').value,
    harvest_season: textOrNull('harvestSeason'),
    public_price: document.getElementById('publicPrice').checked,
    published: document.getElementById('publishedProduct').checked
  };

  if (!payload.name) {
    showToast('Product name is required', 'error');
    button.disabled = false;
    button.textContent = 'Save Product';
    return;
  }

  try {
    const productId = document.getElementById('coffeeProductId').value;
    let result;
    if (productId) {
      result = await supabase
        .from('coffee_products')
        .update(payload)
        .eq('id', productId)
        .select()
        .single();
    } else {
      result = await supabase
        .from('coffee_products')
        .insert(payload)
        .select()
        .single();
    }
    if (result.error) throw result.error;

    const savedProductId = result.data.id;
    await supabase
      .from('coffee_product_images')
      .delete()
      .eq('product_id', savedProductId);

    const imageUrls = document.getElementById('productImageUrls').value
      .split(/\r?\n/)
      .map(url => url.trim())
      .filter(url => /^https?:\/\//i.test(url));
    if (imageUrls.length) {
      const { error: imageError } = await supabase
        .from('coffee_product_images')
        .insert(imageUrls.map((image_url, sort_order) => ({
          product_id: savedProductId,
          image_url,
          sort_order
        })));
      if (imageError) throw imageError;
    }

    showToast(productId ? 'Product updated' : 'Product created', 'success');
    resetProductForm();
    await loadCounts();
  } catch (error) {
    console.error('Failed to save product:', error);
    showToast(error.message || 'Failed to save product', 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'Save Product';
  }
});

document.getElementById('companyName')?.addEventListener('input', event => {
  if (!document.getElementById('publicSlug').dataset.manual) {
    document.getElementById('publicSlug').value = slugify(event.target.value);
  }
});
document.getElementById('publicSlug')?.addEventListener('input', event => {
  event.target.dataset.manual = 'true';
});

document.getElementById('exporterProfileForm')?.addEventListener('submit', async event => {
  event.preventDefault();
  const button = document.getElementById('saveExporterProfileBtn');
  button.disabled = true;
  button.textContent = 'Saving...';

  try {
    const user = await getUser();
    if (!user) throw new Error('Please sign in again.');

    const companyName = document.getElementById('companyName').value.trim();
    const publicSlug = slugify(document.getElementById('publicSlug').value);
    if (!companyName || !publicSlug) throw new Error('Company name and public URL slug are required.');

    const payload = {
      user_id: user.id,
      company_name: companyName,
      public_slug: publicSlug,
      company_description: document.getElementById('companyDescription').value.trim() || null,
      company_logo: document.getElementById('companyLogo').value.trim() || null,
      cover_image: document.getElementById('coverImage').value.trim() || null,
      year_established: document.getElementById('yearEstablished').value ? Number(document.getElementById('yearEstablished').value) : null,
      country: document.getElementById('country').value.trim() || null,
      region: document.getElementById('region').value.trim() || null,
      city: document.getElementById('city').value.trim() || null,
      office_address: document.getElementById('officeAddress').value.trim() || null,
      company_email: document.getElementById('companyEmail').value.trim() || null,
      phone_number: document.getElementById('phoneNumber').value.trim() || null,
      whatsapp_number: document.getElementById('whatsappNumber').value.trim() || null,
      website: document.getElementById('website').value.trim() || null,
      export_license_number: document.getElementById('exportLicense').value.trim() || null,
      annual_export_capacity: document.getElementById('annualCapacity').value.trim() || null,
      is_published: document.getElementById('isPublished').checked
    };

    const result = exporterProfile
      ? await supabase.from('exporter_profiles').update(payload).eq('id', exporterProfile.id).select().single()
      : await supabase.from('exporter_profiles').insert(payload).select().single();
    if (result.error) throw result.error;

    exporterProfile = result.data;
    showToast('Company profile saved', 'success');
    await loadProfile(user);
    await loadCounts();
  } catch (error) {
    console.error('Failed to save exporter profile:', error);
    showToast(error.message || 'Failed to save company profile', 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'Save Company Profile';
  }
});

async function loadCertificates() {
  if (!exporterProfile) return;
  const { data, error } = await supabase
    .from('coffee_certifications')
    .select('*')
    .eq('exporter_id', exporterProfile.id)
    .order('created_at', { ascending: false });
  if (error) throw error;

  const list = document.getElementById('certificationList');
  if (!data?.length) {
    list.innerHTML = '<p style="color:var(--clr-text-3)">No certificates submitted.</p>';
    return;
  }
  list.innerHTML = data.map(certificate => `
    <article style="border:1px solid var(--clr-border);border-radius:14px;padding:var(--sp-lg);margin-bottom:10px">
      <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start">
        <div>
          <strong>${escapeHtml(certificate.certification_name)}</strong>
          <div style="font-size:13px;color:var(--clr-text-3);margin-top:5px">
            ${escapeHtml(certificate.issuing_organization || 'Issuing organization not set')}
            ${certificate.certificate_number ? ` · ${escapeHtml(certificate.certificate_number)}` : ''}
          </div>
        </div>
        <span class="exporter-status ${certificate.verification_status === 'pending' ? 'draft' : ''}">
          ${certificate.verification_status === 'verified' ? 'Verified' : certificate.verification_status === 'rejected' ? 'Rejected' : 'Pending Review'}
        </span>
      </div>
      ${certificate.document_url ? `<a href="${escapeHtml(certificate.document_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm" style="margin-top:12px">View Document</a>` : ''}
    </article>
  `).join('');
}

document.getElementById('certificationForm')?.addEventListener('submit', async event => {
  event.preventDefault();
  if (!exporterProfile) {
    showToast('Save a company profile first', 'error');
    setPanel('company');
    return;
  }
  const button = document.getElementById('saveCertificateBtn');
  button.disabled = true;
  try {
    const documentUrl = document.getElementById('certificateDocumentUrl').value.trim();
    if (!documentUrl) throw new Error('Upload a certificate document first.');
    const payload = {
      exporter_id: exporterProfile.id,
      product_id: document.getElementById('certificateProduct').value || null,
      certification_name: document.getElementById('certificateName').value.trim(),
      issuing_organization: document.getElementById('certificateOrganization').value.trim() || null,
      certificate_number: document.getElementById('certificateNumber').value.trim() || null,
      document_url: documentUrl,
      issue_date: document.getElementById('certificateIssueDate').value || null,
      expiry_date: document.getElementById('certificateExpiryDate').value || null,
      verification_status: 'pending'
    };
    const { error } = await supabase.from('coffee_certifications').insert(payload);
    if (error) throw error;
    event.target.reset();
    showToast('Certificate submitted for verification', 'success');
    await loadCertificates();
  } catch (error) {
    console.error('Failed to submit certificate:', error);
    showToast(error.message || 'Could not submit certificate', 'error');
  } finally {
    button.disabled = false;
  }
});

async function init() {
  const user = await getUser();
  if (!user) {
    window.location.href = 'login.html';
    return;
  }
  const profileType = await getProfileType();
  if (profileType !== 'exporter') {
    window.location.replace('dashboard.html');
    return;
  }

  document.getElementById('exporterUserName').textContent = user.user_metadata?.full_name || user.email?.split('@')[0] || 'Exporter';
  document.getElementById('exporterUserEmail').textContent = user.email || '';
  document.getElementById('exporterAvatar').textContent = (user.email || 'E')[0].toUpperCase();

  try {
    await loadProfile(user);
    await loadCounts();
  } catch (error) {
    console.error('Failed to load exporter dashboard:', error);
    showToast(error.message || 'Failed to load exporter profile', 'error');
  }

  setPanel(location.hash.replace('#', '') || 'overview');
}

init();
