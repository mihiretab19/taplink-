import { supabase } from './supabase-client.js';
import { escapeHtml, showToast } from './main.js';

let exporter = null;

function getSlug() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  const companyIndex = parts.lastIndexOf('company');
  if (companyIndex >= 0 && parts[companyIndex + 1]) {
    return decodeURIComponent(parts[companyIndex + 1]);
  }
  return new URLSearchParams(window.location.search).get('slug');
}

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value || '';
}

async function loadCompany() {
  const slug = getSlug();
  if (!slug) {
    document.getElementById('companyName').textContent = 'Company Not Found';
    document.getElementById('companyAboutText').textContent = 'This public company profile is not available.';
    return;
  }

  const { data, error } = await supabase
    .from('exporter_profiles')
    .select('*')
    .eq('public_slug', slug)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    document.getElementById('companyName').textContent = 'Company Not Found';
    document.getElementById('companyAboutText').textContent = 'This company profile does not exist or is not published.';
    return;
  }
  exporter = data;

  setText('companyName', data.company_name);
  setText('companyLocation', [data.city, data.region, data.country].filter(Boolean).join(' · ') || 'Ethiopia');
  setText('companyDescription', data.company_description);
  setText('companyAboutText', data.company_description || 'This exporter has not added a company description yet.');
  document.title = `${data.company_name} — Coffee Exporter | Taplink`;
  document.getElementById('companyPageTitle').textContent = document.title;
  document.getElementById('companyPageDescription').content =
    data.company_description || `Explore coffee products from ${data.company_name}.`;

  if (data.cover_image) {
    document.getElementById('companyCover').style.backgroundImage = `url("${escapeHtml(data.cover_image)}")`;
  }
  if (data.company_logo) {
    const logo = document.getElementById('companyLogo');
    logo.className = 'company-mark';
    logo.innerHTML = `<img src="${escapeHtml(data.company_logo)}" alt="${escapeHtml(data.company_name)} logo" style="width:100%;height:100%;object-fit:cover;border-radius:16px">`;
  } else {
    document.getElementById('companyLogo').textContent = (data.company_name || 'C')[0].toUpperCase();
  }

  if (data.company_email) {
    document.getElementById('companyEmailBtn').href = `mailto:${encodeURIComponent(data.company_email)}`;
  } else {
    document.getElementById('companyEmailBtn').hidden = true;
  }

  const details = [
    ['Year Established', data.year_established],
    ['Country', data.country],
    ['Region', data.region],
    ['City', data.city],
    ['Office Address', data.office_address],
    ['Annual Export Capacity', data.annual_export_capacity],
    ['Export License', data.export_license_number]
  ].filter(([, value]) => value);
  document.getElementById('companyDetails').innerHTML = details.map(([label, value]) => `
    <div class="company-detail">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(String(value))}</strong>
    </div>
  `).join('');

  await loadProducts();
  await loadCertifications();
  await supabase.rpc('track_exporter_event', {
    p_exporter_id: data.id,
    p_event_type: 'profile_view',
    p_product_id: null
  });
}

async function loadCertifications() {
  const { data, error } = await supabase
    .from('coffee_certifications')
    .select('certification_name,issuing_organization,certificate_number,issue_date,expiry_date,document_url')
    .eq('exporter_id', exporter.id)
    .eq('verification_status', 'verified')
    .order('created_at', { ascending: false });

  const container = document.getElementById('companyCertifications');
  if (error || !data?.length) {
    container.innerHTML =
      '<div class="company-detail"><span>Verification</span><strong>No verified certificates listed</strong></div>';
    return;
  }
  container.innerHTML = data.map(certificate => `
    <div class="company-detail">
      <span>Verified Certificate</span>
      <strong>${escapeHtml(certificate.certification_name)}</strong>
      ${certificate.issuing_organization ? `<div style="font-size:12px;color:var(--clr-text-3);margin-top:6px">${escapeHtml(certificate.issuing_organization)}</div>` : ''}
      ${certificate.document_url ? `<a href="${escapeHtml(certificate.document_url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:8px;font-size:12px;color:var(--clr-primary)">View document</a>` : ''}
    </div>
  `).join('');
}

async function loadProducts() {
  const { data, error } = await supabase
    .from('coffee_products')
    .select('*, coffee_product_images(id,image_url,sort_order)')
    .eq('exporter_id', exporter.id)
    .eq('published', true)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Failed to load products:', error);
    document.getElementById('companyProducts').innerHTML =
      '<div class="product-card"><div class="product-body">Products are temporarily unavailable.</div></div>';
    return;
  }

  if (!data?.length) {
    document.getElementById('companyProducts').innerHTML =
      '<div class="product-card"><div class="product-body">No published coffee products yet.</div></div>';
    return;
  }

  document.getElementById('companyProducts').innerHTML = data.map(product => {
    const images = (product.coffee_product_images || []).sort((a, b) => a.sort_order - b.sort_order);
    const image = images[0]?.image_url;
    const price = product.public_price && product.price
      ? `${escapeHtml(product.currency || '')} ${escapeHtml(String(product.price))}${product.pricing_unit ? ' / ' + escapeHtml(product.pricing_unit) : ''}`
      : 'Request quotation';
    return `
      <article class="product-card" data-product-id="${product.id}">
        <div class="product-image">
          ${image
            ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(product.name)}" loading="lazy">`
            : '<span>Coffee Product</span>'}
        </div>
        <div class="product-body">
          <h3>${escapeHtml(product.name)}</h3>
          <div class="product-meta">
            ${product.origin_country ? escapeHtml(product.origin_country) : ''}
            ${product.processing_method ? ` · ${escapeHtml(product.processing_method)}` : ''}
            ${product.grade ? ` · Grade ${escapeHtml(product.grade)}` : ''}
            ${product.cupping_score ? `<br>Cupping score: ${escapeHtml(String(product.cupping_score))}` : ''}
            <br><strong>${price}</strong>
          </div>
        </div>
      </article>
    `;
  }).join('');

  const productSelect = document.getElementById('inquiryProduct');
  productSelect.innerHTML = '<option value="">General inquiry</option>' +
    data.map(product => `<option value="${product.id}">${escapeHtml(product.name)}</option>`).join('');

  document.querySelectorAll('.product-card[data-product-id]').forEach(card => {
    card.addEventListener('click', () => {
      supabase.rpc('track_exporter_event', {
        p_exporter_id: exporter.id,
        p_event_type: 'product_view',
        p_product_id: card.dataset.productId
      });
    });
  });
}

document.getElementById('inquiryForm')?.addEventListener('submit', async event => {
  event.preventDefault();
  if (!exporter) return;

  const button = document.getElementById('inquirySubmitBtn');
  button.disabled = true;
  button.textContent = 'Submitting...';

  try {
    const quantity = document.getElementById('inquiryQuantity').value;
    const { error } = await supabase.rpc('submit_buyer_inquiry', {
      p_exporter_id: exporter.id,
      p_product_id: document.getElementById('inquiryProduct').value || null,
      p_buyer_name: document.getElementById('inquiryBuyerName').value.trim(),
      p_company_name: document.getElementById('inquiryCompanyName').value.trim(),
      p_country: document.getElementById('inquiryCountry').value.trim(),
      p_email: document.getElementById('inquiryEmail').value.trim(),
      p_phone_number: document.getElementById('inquiryPhone').value.trim(),
      p_required_quantity: quantity ? Number(quantity) : null,
      p_preferred_quantity_unit: document.getElementById('inquiryUnit').value.trim(),
      p_destination_country: document.getElementById('inquiryDestination').value.trim(),
      p_message: document.getElementById('inquiryMessage').value.trim()
    });
    if (error) throw error;
    event.target.reset();
    showToast('Inquiry submitted successfully', 'success');
  } catch (error) {
    console.error('Failed to submit inquiry:', error);
    showToast(error.message || 'Could not submit inquiry', 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'Submit Inquiry';
  }
});

loadCompany().catch(error => {
  console.error('Failed to load company profile:', error);
  document.getElementById('companyName').textContent = 'Company Not Found';
  document.getElementById('companyAboutText').textContent =
    'This company profile is unavailable or could not be loaded.';
});
