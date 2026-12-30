// Live read/write sync between TrimGo backend state and Supabase PostgreSQL
// Uses exact column mappings matching migrations 0001–0006 + seed.sql.
const sb = require('./supabase_client');

const syncStats = {
  enabled: false,
  hydratedAt: null,
  writesOk: 0,
  writesFailed: 0,
  lastError: null
};

function isSyncEnabled() {
  return sb.isConfigured() && process.env.TRIMGO_SYNC_SUPABASE !== 'false';
}

function getSyncStats() {
  return { ...syncStats, enabled: isSyncEnabled() };
}

// Sequential FIFO write queue so auth.users -> public.users -> barbers -> bookings
// and booking status transitions ALWAYS reach Supabase in strict causal order.
let writeQueue = Promise.resolve();

function runBg(label, fn) {
  if (!isSyncEnabled()) return;
  writeQueue = writeQueue
    .then(async () => {
      await fn();
      syncStats.writesOk += 1;
    })
    .catch((err) => {
      syncStats.writesFailed += 1;
      syncStats.lastError = `${label}: ${err.message}`;
      console.error(`[Supabase Sync] ${label} failed:`, err.message);
    });
}

function flushSync() {
  return writeQueue;
}

// Hydrate live catalog, settings, barbers, bookings, payments, refunds & commissions from Supabase
async function hydrateDbFromSupabase(db) {
  if (!isSyncEnabled()) return { hydrated: false, reason: 'disabled' };
  try {
    const [settingsRows, userRows, servicesRows, pkgRows, barberRows, bookingRows, payRows, refundRows, commRows, cmpRows, audRows] =
      await Promise.all([
        sb.select('platform_settings', 'select=*&limit=1'),
        sb.select('users', 'select=*&order=created_at'),
        sb.select('services', 'select=*&order=sort_order'),
        sb.select('packages', 'select=*&order=sort_order'),
        sb.select('barbers', 'select=*'),
        sb.select('bookings', 'select=*&order=created_at.desc'),
        sb.select('payments', 'select=*&order=created_at.desc'),
        sb.select('refunds', 'select=*&order=created_at.desc'),
        sb.select('commissions', 'select=*&order=created_at.desc'),
        sb.select('complaints', 'select=*&order=created_at.desc'),
        sb.select('admin_audit_logs', 'select=*&order=created_at.desc&limit=100')
      ]);

    if (Array.isArray(userRows) && userRows.length) {
      const localById = new Map(db.users.map((u) => [u.id, u]));
      const merged = userRows.map((u) => {
        const prev = localById.get(u.id);
        return {
          id: u.id,
          role: u.role,
          fullName: u.full_name || prev?.fullName || 'TrimGo User',
          username: u.username || prev?.username || null,
          phone: u.phone || null,
          email: u.email || null,
          avatarUrl: u.avatar_url || null,
          // Keep passwordHash from Supabase (or local admin passwordHash)
          passwordHash: u.password_hash || prev?.passwordHash || null,
          totpSecret: prev?.totpSecret || null,
          phoneVerified: Boolean(u.phone_verified),
          isActive: Boolean(u.is_active),
          mfaEnabled: Boolean(u.mfa_enabled),
          deletedAt: u.deleted_at || null,
          createdAt: u.created_at,
          updatedAt: u.updated_at
        };
      });
      // Preserve local-only users (e.g., created while offline) without clobbering
      for (const localUser of db.users) {
        if (!merged.some((m) => m.id === localUser.id)) merged.push(localUser);
      }
      db.users = merged;
    }

    if (settingsRows?.[0]) {
      const s = settingsRows[0];
      Object.assign(db.platformSettings, {
        launchCity: s.launch_city,
        currency: s.currency,
        defaultCommissionPct: Number(s.default_commission_pct),
        defaultTravelFeePaise: Number(s.default_travel_fee_paise),
        hygieneKitFeePaise: Number(s.hygiene_kit_fee_paise),
        taxGstPct: Number(s.tax_gst_pct),
        defaultTravelBufferBeforeMins: Number(s.default_travel_buffer_before_mins),
        defaultTravelBufferAfterMins: Number(s.default_travel_buffer_after_mins),
        freeCancelWindowMins: Number(s.free_cancel_window_mins),
        lateCancelRefundPct: Number(s.late_cancel_refund_pct),
        onTheWayCancelRefundPct: Number(s.on_the_way_cancel_refund_pct),
        maxReschedulesPerBooking: Number(s.max_reschedules_per_booking),
        minRescheduleNoticeMins: Number(s.min_reschedule_notice_mins)
      });
    }

    if (Array.isArray(servicesRows) && servicesRows.length) {
      db.services = servicesRows.map((s) => ({
        id: s.id,
        slug: s.slug,
        type: 'service',
        name: s.name,
        category: s.category,
        description: s.description,
        durationMins: s.duration_mins,
        pricePaise: s.price_paise,
        hygieneKitIncluded: s.hygiene_kit_included,
        icon: s.icon_name || 'content_cut',
        sortOrder: s.sort_order,
        featured: s.is_featured,
        isActive: s.is_active
      }));
    }

    if (Array.isArray(pkgRows) && pkgRows.length) {
      db.packages = pkgRows.map((p) => ({
        id: p.id,
        slug: p.slug,
        type: 'package',
        name: p.name,
        category: 'packages',
        description: p.description,
        durationMins: p.total_duration_mins,
        pricePaise: p.price_paise,
        compareAtPaise: p.compare_at_paise,
        icon: 'inventory_2',
        sortOrder: p.sort_order,
        isActive: p.is_active
      }));
    }

    if (Array.isArray(barberRows) && barberRows.length) {
      db.barbers = barberRows.map((b) => {
        const prev = db.barbers.find((x) => x.id === b.id);
        return {
          id: b.id,
          userId: b.user_id,
          displayName: b.display_name,
          bio: b.bio || prev?.bio || '',
          specialty: b.specialty,
          experienceYears: b.experience_years,
          serviceArea: b.service_area,
          city: b.city,
          distanceKm: prev?.distanceKm ?? 1.8,
          baseLat: b.base_lat,
          baseLng: b.base_lng,
          serviceRadiusKm: Number(b.service_radius_km || 8),
          profilePhotoUrl: b.profile_photo_url || prev?.profilePhotoUrl || null,
          initials: b.display_name.split(' ').map((x) => x[0]).join('').slice(0, 2).toUpperCase(),
          languages: b.languages || ['English', 'Tamil'],
          verificationStatus: b.verification_status,
          rejectionReason: b.rejection_reason,
          hygienePledgeVersion: b.hygiene_pledge_version,
          hygienePledgeAcceptedAt: b.hygiene_pledge_accepted_at,
          approvedBy: b.approved_by,
          approvedAt: b.approved_at,
          isOnline: b.is_online,
          isActive: b.is_active,
          commissionOverridePct: b.commission_override_pct != null ? Number(b.commission_override_pct) : null,
          ratingAvg: Number(b.rating_avg || 0),
          reviewCount: Number(b.review_count || 0),
          completedJobsCount: Number(b.completed_jobs_count || 0)
        };
      });
    }

    if (Array.isArray(bookingRows) && bookingRows.length) {
      db.bookings = bookingRows.map((b) => ({
        id: b.id,
        bookingCode: b.booking_code,
        customerId: b.customer_id,
        barberId: b.barber_id,
        addressId: b.address_id,
        serviceAddressLabel: b.service_address_label,
        serviceAddressLine: b.service_address_line,
        serviceArea: b.service_area,
        serviceCity: b.service_city,
        serviceLat: b.service_lat,
        serviceLng: b.service_lng,
        dateId: String(b.scheduled_start).slice(0, 10),
        dateLabel: new Date(b.scheduled_start).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
        slotLabel: new Date(b.scheduled_start).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }),
        scheduledStart: b.scheduled_start,
        scheduledEnd: b.scheduled_end,
        serviceDurationMins: b.service_duration_mins,
        travelBufferBeforeMins: b.travel_buffer_before_mins,
        travelBufferAfterMins: b.travel_buffer_after_mins,
        blockedFrom: b.blocked_from,
        blockedUntil: b.blocked_until,
        items: [{ name: 'Doorstep Grooming', durationMins: b.service_duration_mins, unitPricePaise: b.subtotal_paise, quantity: 1 }],
        subtotalPaise: b.subtotal_paise,
        hygieneKitFeePaise: b.hygiene_kit_fee_paise,
        travelFeePaise: b.travel_fee_paise,
        discountPaise: b.discount_paise,
        taxPaise: b.tax_paise,
        totalPaise: b.total_paise,
        priceConfirmedByCustomer: b.price_confirmed_by_customer,
        status: b.status,
        paymentMethod: b.payment_method,
        rescheduleCount: b.reschedule_count || 0,
        etaMins: b.eta_mins,
        createdAt: b.created_at,
        updatedAt: b.updated_at
      }));
      // service.js uses post-increment (bookingSeq++), so store max + 1
      let maxBookingNum = Number(db.meta?.bookingSeq || 1043) - 1;
      for (const b of bookingRows) {
        const m = String(b.booking_code || '').match(/(\d+)$/);
        if (m) maxBookingNum = Math.max(maxBookingNum, Number(m[1]));
      }
      db.meta = db.meta || {};
      db.meta.bookingSeq = maxBookingNum + 1;
    }

    if (Array.isArray(payRows)) {
      db.payments = payRows.map((p) => ({
        id: p.id,
        bookingId: p.booking_id,
        customerId: p.customer_id,
        receiptNumber: p.receipt_number,
        method: p.method,
        status: p.status,
        amountPaise: p.amount_paise,
        currency: p.currency,
        razorpayOrderId: p.razorpay_order_id,
        razorpayPaymentId: p.razorpay_payment_id,
        razorpaySignatureVerified: p.razorpay_signature_verified,
        razorpayWebhookEventId: p.razorpay_webhook_event_id,
        methodMeta: p.method_meta || {},
        paidAt: p.paid_at,
        createdAt: p.created_at,
        updatedAt: p.updated_at
      }));
      let maxReceiptNum = Number(db.meta?.receiptSeq || 1043) - 1;
      for (const p of payRows) {
        const m = String(p.receipt_number || '').match(/(\d+)$/);
        if (m) maxReceiptNum = Math.max(maxReceiptNum, Number(m[1]));
      }
      db.meta = db.meta || {};
      db.meta.receiptSeq = maxReceiptNum + 1;
    }

    if (Array.isArray(refundRows)) {
      db.refunds = refundRows.map((r) => ({
        id: r.id,
        paymentId: r.payment_id,
        bookingId: r.booking_id,
        requestedBy: r.requested_by,
        approvedBy: r.approved_by,
        amountPaise: r.amount_paise,
        refundPct: Number(r.refund_pct),
        reason: r.reason,
        status: r.status,
        processedAt: r.processed_at,
        createdAt: r.created_at
      }));
    }

    if (Array.isArray(commRows)) {
      db.commissions = commRows.map((c) => ({
        id: c.id,
        bookingId: c.booking_id,
        barberId: c.barber_id,
        grossAmountPaise: c.gross_amount_paise,
        travelFeePaise: c.travel_fee_paise,
        commissionPct: Number(c.commission_pct),
        commissionPaise: c.commission_paise,
        barberPayoutPaise: c.barber_payout_paise,
        status: c.status,
        payoutReference: c.payout_reference,
        paidAt: c.paid_at,
        createdAt: c.created_at
      }));
    }

    if (Array.isArray(cmpRows)) {
      db.complaints = cmpRows.map((c) => ({
        id: c.id,
        complaintCode: c.complaint_code,
        bookingId: c.booking_id,
        reporterId: c.reporter_id,
        category: c.category,
        severity: c.severity,
        subject: c.subject,
        description: c.description,
        status: c.status,
        resolutionNote: c.resolution_note,
        createdAt: c.created_at
      }));
    }

    if (Array.isArray(audRows)) {
      db.adminAuditLogs = audRows.map((a) => ({
        id: a.id,
        actorId: a.actor_id,
        action: a.action,
        targetTable: a.target_table,
        targetId: a.target_id,
        oldValues: a.old_values,
        newValues: a.new_values,
        createdAt: a.created_at
      }));
    }

    syncStats.enabled = true;
    syncStats.hydratedAt = new Date().toISOString();
    return {
      hydrated: true,
      services: db.services.length,
      packages: db.packages.length,
      barbers: db.barbers.length,
      bookings: db.bookings.length
    };
  } catch (err) {
    syncStats.lastError = `hydrate: ${err.message}`;
    console.error('[Supabase Sync] Hydrate failed:', err.message);
    return { hydrated: false, error: err.message };
  }
}

// Write-through helpers (non-blocking, exact Postgres schema mapping)
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

function syncBookingUpsert(b) {
  runBg('booking_upsert', () =>
    sb.upsert('bookings', {
      id: b.id,
      booking_code: b.bookingCode,
      customer_id: isUuid(b.customerId) ? b.customerId : null,
      barber_id: b.barberId,
      address_id: isUuid(b.addressId) ? b.addressId : null,
      service_address_label: b.serviceAddressLabel,
      service_address_line: b.serviceAddressLine,
      service_area: b.serviceArea,
      service_city: b.serviceCity || 'Puducherry',
      service_lat: b.serviceLat,
      service_lng: b.serviceLng,
      scheduled_start: b.scheduledStart,
      service_duration_mins: b.serviceDurationMins,
      travel_buffer_before_mins: b.travelBufferBeforeMins,
      travel_buffer_after_mins: b.travelBufferAfterMins,
      scheduled_end: b.scheduledEnd,
      blocked_from: b.blockedFrom,
      blocked_until: b.blockedUntil,
      subtotal_paise: b.subtotalPaise,
      hygiene_kit_fee_paise: b.hygieneKitFeePaise,
      travel_fee_paise: b.travelFeePaise,
      discount_paise: b.discountPaise,
      tax_paise: b.taxPaise,
      total_paise: b.totalPaise,
      price_confirmed_by_customer: b.priceConfirmedByCustomer,
      status: b.status,
      payment_method: b.paymentMethod,
      eta_mins: b.etaMins,
      reschedule_count: b.rescheduleCount || 0,
      cancel_reason: b.cancelReason || null
    })
  );
}

function syncPaymentUpsert(p) {
  runBg('payment_upsert', () =>
    sb.upsert('payments', {
      id: p.id,
      booking_id: p.bookingId,
      customer_id: isUuid(p.customerId) ? p.customerId : null,
      receipt_number: p.receiptNumber,
      method: p.method,
      status: p.status,
      amount_paise: p.amountPaise,
      currency: p.currency || 'INR',
      razorpay_order_id: p.razorpayOrderId,
      razorpay_payment_id: p.razorpayPaymentId,
      razorpay_signature_verified: Boolean(p.razorpaySignatureVerified),
      razorpay_webhook_event_id: p.razorpayWebhookEventId,
      method_meta: p.methodMeta || {},
      paid_at: p.paidAt,
      failure_reason: p.failureReason || null
    })
  );
}

function syncBarberUpdate(b) {
  runBg('barber_update', () =>
    sb.patch('barbers', `id=eq.${encodeURIComponent(b.id)}`, {
      verification_status: b.verificationStatus,
      rejection_reason: b.rejectionReason,
      approved_by: isUuid(b.approvedBy) ? b.approvedBy : null,
      approved_at: b.approvedAt,
      is_online: b.isOnline
    })
  );
}

function syncSettingsUpdate(s) {
  runBg('settings_update', () =>
    sb.patch('platform_settings', 'id=eq.1', {
      default_commission_pct: s.defaultCommissionPct,
      default_travel_fee_paise: s.defaultTravelFeePaise,
      hygiene_kit_fee_paise: s.hygieneKitFeePaise,
      tax_gst_pct: s.taxGstPct,
      default_travel_buffer_before_mins: s.defaultTravelBufferBeforeMins,
      default_travel_buffer_after_mins: s.defaultTravelBufferAfterMins,
      free_cancel_window_mins: s.freeCancelWindowMins,
      late_cancel_refund_pct: s.lateCancelRefundPct,
      on_the_way_cancel_refund_pct: s.onTheWayCancelRefundPct,
      max_reschedules_per_booking: s.maxReschedulesPerBooking,
      min_reschedule_notice_mins: s.minRescheduleNoticeMins
    })
  );
}

function syncConsentUpsert(c) {
  runBg('consent_upsert', () =>
    sb.upsert(
      'user_consents',
      {
        id: c.id,
        user_id: c.userId,
        consent_type: c.consentType,
        policy_version: c.policyVersion,
        granted: c.granted,
        granted_at: c.grantedAt,
        revoked_at: c.revokedAt
      },
      'user_id,consent_type,policy_version'
    )
  );
}

function syncRefundUpsert(r) {
  runBg('refund_upsert', () =>
    sb.upsert('refunds', {
      id: r.id,
      payment_id: r.paymentId,
      booking_id: r.bookingId,
      requested_by: isUuid(r.requestedBy) ? r.requestedBy : null,
      approved_by: isUuid(r.approvedBy) ? r.approvedBy : null,
      amount_paise: r.amountPaise,
      refund_pct: r.refundPct,
      reason: r.reason,
      status: r.status,
      processed_at: r.processedAt || null
    })
  );
}

function syncComplaintUpsert(c) {
  runBg('complaint_upsert', () =>
    sb.upsert('complaints', {
      id: c.id,
      complaint_code: c.complaintCode,
      booking_id: isUuid(c.bookingId) ? c.bookingId : null,
      reporter_id: isUuid(c.reporterId) ? c.reporterId : null,
      category: c.category,
      severity: c.severity,
      subject: c.subject,
      description: c.description,
      status: c.status,
      resolution_note: c.resolutionNote || null,
      resolved_at: c.resolvedAt || null
    })
  );
}

function syncUserUpsert(u) {
  runBg('user_upsert', async () => {
    const authEmail = u.email || (u.username ? `${u.username}@users.trimgo.local` : undefined);
    await sb.ensureAuthUser({
      id: u.id,
      phone: u.phone || undefined,
      email: authEmail,
      fullName: u.fullName
    });
    await sb.upsert('users', {
      id: u.id,
      role: u.role || 'customer',
      full_name: u.fullName || null,
      username: u.username || null,
      ...(u.passwordHash && u.role !== 'admin' ? { password_hash: u.passwordHash } : {}),
      phone: u.phone || null,
      email: u.email || null,
      phone_verified: Boolean(u.phoneVerified),
      is_active: u.isActive !== false,
      mfa_enabled: Boolean(u.mfaEnabled),
      last_login_at: u.lastLoginAt || new Date().toISOString(),
      deleted_at: u.deletedAt || null
    });
  });
}

// Synchronous/awaited user write used by register so the row is guaranteed in Supabase immediately
async function saveUserNow(u) {
  if (!isSyncEnabled()) return { saved: false, reason: 'sync_disabled' };
  const authEmail = u.email || (u.username ? `${u.username}@users.trimgo.local` : undefined);
  await sb.ensureAuthUser({
    id: u.id,
    phone: u.phone || undefined,
    email: authEmail,
    fullName: u.fullName
  });
  await sb.upsert('users', {
    id: u.id,
    role: u.role || 'customer',
    full_name: u.fullName || null,
    username: u.username || null,
    ...(u.passwordHash && u.role !== 'admin' ? { password_hash: u.passwordHash } : {}),
    phone: u.phone || null,
    email: u.email || null,
    phone_verified: Boolean(u.phoneVerified),
    is_active: u.isActive !== false,
    mfa_enabled: Boolean(u.mfaEnabled),
    last_login_at: u.lastLoginAt || new Date().toISOString(),
    deleted_at: u.deletedAt || null
  });
  syncStats.writesOk += 1;
  return { saved: true };
}

function syncOtpUpsert(r) {
  const rowId = isUuid(r.dbId) ? r.dbId : (isUuid(r.id) ? r.id : null);
  if (!rowId) return;
  runBg('otp_upsert', () =>
    sb.upsert('otp_rate_limits', {
      id: rowId,
      phone: r.phone,
      purpose: r.purpose || 'login',
      otp_hash: r.otpHash || null,
      attempts: r.attempts || 0,
      max_attempts: r.maxAttempts || 5,
      expires_at: r.expiresAt,
      last_sent_at: r.lastSentAt,
      locked_until: r.lockedUntil || null,
      consumed_at: r.consumedAt || null
    })
  );
}

function syncBarberUpsert(b) {
  runBg('barber_upsert', () =>
    sb.upsert('barbers', {
      id: b.id,
      user_id: b.userId,
      display_name: b.displayName,
      bio: b.bio || null,
      specialty: b.specialty || 'Haircut & Grooming',
      experience_years: b.experienceYears || 0,
      service_area: b.serviceArea || 'White Town',
      city: b.city || 'Puducherry',
      base_lat: b.baseLat ?? null,
      base_lng: b.baseLng ?? null,
      service_radius_km: b.serviceRadiusKm || 8,
      profile_photo_url: b.profilePhotoUrl || null,
      languages: b.languages || ['English', 'Tamil'],
      verification_status: b.verificationStatus || 'pending',
      rejection_reason: b.rejectionReason || null,
      hygiene_pledge_version: b.hygienePledgeVersion || null,
      hygiene_pledge_accepted_at: b.hygienePledgeAcceptedAt || null,
      approved_by: isUuid(b.approvedBy) ? b.approvedBy : null,
      approved_at: b.approvedAt || null,
      is_online: Boolean(b.isOnline),
      is_active: b.isActive !== false
    })
  );
}

function syncVerificationDocUpsert(doc) {
  runBg('verification_doc_upsert', () =>
    sb.upsert('verification_documents', {
      id: doc.id,
      barber_id: doc.barberId,
      doc_type: doc.docType,
      storage_bucket: doc.storageBucket || 'verification-docs',
      storage_path: doc.storagePath,
      file_sha256: doc.fileSha256 || null,
      mime_type: doc.mimeType || 'image/jpeg',
      doc_number_last4: doc.docNumberLast4 || null,
      is_encrypted: true,
      encryption_key_ref: doc.encryptionKeyRef || null,
      status: doc.status || 'pending'
    }, 'barber_id,doc_type')
  );
}

function syncAuditInsert(a) {
  runBg('audit_insert', () =>
    sb.insert('admin_audit_logs', {
      actor_id: isUuid(a.actorId) ? a.actorId : null,
      action: a.action,
      target_table: a.targetTable,
      target_id: a.targetId,
      old_values: a.oldValues,
      new_values: a.newValues
    })
  );
}

module.exports = {
  isSyncEnabled,
  getSyncStats,
  flushSync,
  hydrateDbFromSupabase,
  syncUserUpsert,
  saveUserNow,
  syncOtpUpsert,
  syncBarberUpsert,
  syncVerificationDocUpsert,
  syncBookingUpsert,
  syncPaymentUpsert,
  syncBarberUpdate,
  syncSettingsUpdate,
  syncConsentUpsert,
  syncRefundUpsert,
  syncComplaintUpsert,
  syncAuditInsert
};
