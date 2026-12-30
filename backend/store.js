const fs = require('fs');
const path = require('path');
const { hashPassword } = require('./crypto');

// On Vercel / serverless platforms, __dirname is read-only; use /tmp for ephemeral local cache
// while real persistence lives in Supabase PostgreSQL via supabase_sync.js.
const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'trimgo-data')
  : path.join(__dirname, '.data');
const DB_FILE = path.join(DATA_DIR, 'trimgo_db.json');
const VAULT_DIR = path.join(DATA_DIR, 'vault', 'verification-docs');
const EVIDENCE_DIR = path.join(DATA_DIR, 'vault', 'complaint-evidence');

function ensureDirs() {
  fs.mkdirSync(VAULT_DIR, { recursive: true });
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
}

function createInitialSeed() {
  const adminEmail = (process.env.TRIMGO_ADMIN_EMAIL || 'admin@trimgo.local').toLowerCase();
  const adminPassword = process.env.TRIMGO_ADMIN_PASSWORD || 'TrimGoAdmin!2026';
  const adminTotpSecret = process.env.TRIMGO_ADMIN_TOTP_SECRET || 'JBSWY3DPEHPK3PXP';
  const now = new Date().toISOString();

  const barbers = [
    {
      id: 'eeeeeeee-0000-4000-8000-000000000001',
      userId: 'cccccccc-0000-4000-8000-000000000001',
      displayName: 'Karthik Sundaram',
      bio: 'Master barber specializing in tailored fades, scissor crops, and hygienic hot-towel shaves.',
      specialty: 'Fade & Scissor Specialist',
      experienceYears: 7,
      serviceArea: 'White Town',
      city: 'Puducherry',
      distanceKm: 1.2,
      baseLat: 11.9330,
      baseLng: 79.8335,
      serviceRadiusKm: 8,
      profilePhotoUrl: '/stitch_trimgo_grooming_platform_design/3._customer_home/images/image_2.png',
      initials: 'KS',
      languages: ['English', 'Tamil'],
      verificationStatus: 'approved',
      rejectionReason: null,
      hygienePledgeVersion: '2026-v1',
      hygienePledgeAcceptedAt: now,
      approvedBy: 'aaaaaaaa-0000-4000-8000-000000000001',
      approvedAt: now,
      isOnline: true,
      isActive: true,
      commissionOverridePct: null,
      ratingAvg: 4.9,
      reviewCount: 214,
      completedJobsCount: 214
    },
    {
      id: 'eeeeeeee-0000-4000-8000-000000000002',
      userId: 'cccccccc-0000-4000-8000-000000000002',
      displayName: 'Vignesh Raj',
      bio: 'Sharp beard sculpting, straight-razor lineups, and modern texture styling at home.',
      specialty: 'Beard Sculpting & Styling',
      experienceYears: 5,
      serviceArea: 'Lawspet',
      city: 'Puducherry',
      distanceKm: 2.8,
      baseLat: 11.9547,
      baseLng: 79.8152,
      serviceRadiusKm: 8,
      profilePhotoUrl: null,
      initials: 'VR',
      languages: ['English', 'Tamil'],
      verificationStatus: 'approved',
      rejectionReason: null,
      hygienePledgeVersion: '2026-v1',
      hygienePledgeAcceptedAt: now,
      approvedBy: 'aaaaaaaa-0000-4000-8000-000000000001',
      approvedAt: now,
      isOnline: true,
      isActive: true,
      commissionOverridePct: null,
      ratingAvg: 4.8,
      reviewCount: 168,
      completedJobsCount: 168
    },
    {
      id: 'eeeeeeee-0000-4000-8000-000000000003',
      userId: 'cccccccc-0000-4000-8000-000000000003',
      displayName: 'Prakash Mani',
      bio: '10 years of classic cuts, soothing head massages, and coastal-care express facials.',
      specialty: 'Classic Cut & Facial',
      experienceYears: 10,
      serviceArea: 'Heritage Town',
      city: 'Puducherry',
      distanceKm: 1.9,
      baseLat: 11.9365,
      baseLng: 79.8250,
      serviceRadiusKm: 10,
      profilePhotoUrl: null,
      initials: 'PM',
      languages: ['English', 'Tamil', 'French'],
      verificationStatus: 'approved',
      rejectionReason: null,
      hygienePledgeVersion: '2026-v1',
      hygienePledgeAcceptedAt: now,
      approvedBy: 'aaaaaaaa-0000-4000-8000-000000000001',
      approvedAt: now,
      isOnline: true,
      isActive: true,
      commissionOverridePct: null,
      ratingAvg: 4.9,
      reviewCount: 310,
      completedJobsCount: 310
    },
    {
      id: 'eeeeeeee-0000-4000-8000-000000000004',
      userId: 'cccccccc-0000-4000-8000-000000000004',
      displayName: 'Senthil Kumar',
      bio: 'Pending verification — hidden from customers until admin approves ID.',
      specialty: 'Haircut & Shave',
      experienceYears: 3,
      serviceArea: 'Muthialpet',
      city: 'Puducherry',
      distanceKm: 3.1,
      baseLat: 11.9495,
      baseLng: 79.8322,
      serviceRadiusKm: 6,
      profilePhotoUrl: null,
      initials: 'SK',
      languages: ['Tamil'],
      verificationStatus: 'pending',
      rejectionReason: null,
      hygienePledgeVersion: null,
      hygienePledgeAcceptedAt: null,
      approvedBy: null,
      approvedAt: null,
      isOnline: false,
      isActive: true,
      commissionOverridePct: null,
      ratingAvg: 0,
      reviewCount: 0,
      completedJobsCount: 0
    }
  ];

  // Weekly availability 09:00 - 21:00 IST for approved barbers
  const availability = [];
  for (const b of barbers.slice(0, 3)) {
    for (let dow = 0; dow <= 6; dow++) {
      availability.push({
        id: `avail-${b.id.slice(-4)}-${dow}`,
        barberId: b.id,
        dayOfWeek: dow,
        specificDate: null,
        startTime: '09:00',
        endTime: '21:00',
        isAvailable: true
      });
    }
  }

  return {
    meta: { schemaVersion: 1, seededAt: now, bookingSeq: 1043, receiptSeq: 1043 },
    platformSettings: {
      id: 1,
      launchCity: 'Puducherry',
      currency: 'INR',
      defaultCommissionPct: 20,
      defaultTravelFeePaise: 4900,
      hygieneKitFeePaise: 0,
      taxGstPct: 0,
      defaultTravelBufferBeforeMins: 15,
      defaultTravelBufferAfterMins: 15,
      freeCancelWindowMins: 120,
      lateCancelRefundPct: 50,
      onTheWayCancelRefundPct: 0,
      noShowRefundPct: 0,
      maxReschedulesPerBooking: 2,
      minRescheduleNoticeMins: 60,
      maxAdvanceBookingDays: 30,
      barberRequestTimeoutMins: 10,
      otpExpirySeconds: 300,
      otpResendCooldownSeconds: 30,
      otpMaxAttempts: 5,
      hygieneGuidelinesVersion: '2026-v1',
      updatedAt: now
    },
    users: [
      {
        id: 'aaaaaaaa-0000-4000-8000-000000000001',
        role: 'admin',
        fullName: 'TrimGo Admin',
        phone: null,
        email: adminEmail,
        passwordHash: hashPassword(adminPassword),
        totpSecret: adminTotpSecret,
        phoneVerified: false,
        isActive: true,
        mfaEnabled: true,
        createdAt: now,
        updatedAt: now
      },
      {
        id: 'bbbbbbbb-0000-4000-8000-000000000001',
        role: 'customer',
        fullName: 'Arjun Narayanan',
        phone: '+919842311045',
        email: 'arjun@pondy.local',
        passwordHash: null,
        totpSecret: null,
        phoneVerified: true,
        isActive: true,
        mfaEnabled: false,
        createdAt: now,
        updatedAt: now
      },
      {
        id: 'cccccccc-0000-4000-8000-000000000001',
        role: 'barber',
        fullName: 'Karthik Sundaram',
        phone: '+919842300112',
        email: null,
        phoneVerified: true,
        isActive: true,
        mfaEnabled: false,
        createdAt: now,
        updatedAt: now
      },
      {
        id: 'cccccccc-0000-4000-8000-000000000002',
        role: 'barber',
        fullName: 'Vignesh Raj',
        phone: '+919842300113',
        email: null,
        phoneVerified: true,
        isActive: true,
        mfaEnabled: false,
        createdAt: now,
        updatedAt: now
      },
      {
        id: 'cccccccc-0000-4000-8000-000000000003',
        role: 'barber',
        fullName: 'Prakash Mani',
        phone: '+919842300114',
        email: null,
        phoneVerified: true,
        isActive: true,
        mfaEnabled: false,
        createdAt: now,
        updatedAt: now
      },
      {
        id: 'cccccccc-0000-4000-8000-000000000004',
        role: 'barber',
        fullName: 'Senthil Kumar',
        phone: '+919842300115',
        email: null,
        phoneVerified: true,
        isActive: true,
        mfaEnabled: false,
        createdAt: now,
        updatedAt: now
      }
    ],
    barbers,
    verificationDocuments: [],
    addresses: [
      {
        id: 'dddddddd-0000-4000-8000-000000000001',
        userId: 'bbbbbbbb-0000-4000-8000-000000000001',
        label: 'Home',
        area: 'White Town',
        line: '14 Rue Romain Rolland, Puducherry 605001',
        city: 'Puducherry',
        state: 'Puducherry',
        postalCode: '605001',
        lat: 11.9338,
        lng: 79.8350,
        icon: 'home',
        isDefault: true
      },
      {
        id: 'dddddddd-0000-4000-8000-000000000002',
        userId: 'bbbbbbbb-0000-4000-8000-000000000001',
        label: 'Office',
        area: 'Anna Nagar',
        line: '42 Kamaraj Salai, Puducherry 605005',
        city: 'Puducherry',
        state: 'Puducherry',
        postalCode: '605005',
        lat: 11.9369,
        lng: 79.8111,
        icon: 'apartment',
        isDefault: false
      }
    ],
    services: [
      { id: '11111111-1111-4111-8111-111111111101', slug: 'classic-haircut', type: 'service', name: 'Haircut', category: 'haircut', description: 'Precision classic cut with neck cleanup and styling finish.', durationMins: 35, pricePaise: 39900, hygieneKitIncluded: true, icon: 'content_cut', sortOrder: 10, featured: true, isActive: true },
      { id: '11111111-1111-4111-8111-111111111102', slug: 'executive-haircut', type: 'service', name: 'Executive Haircut', category: 'haircut', description: 'Tailored fade or scissor cut with wash-style prep and scalp massage.', durationMins: 45, pricePaise: 49900, hygieneKitIncluded: true, icon: 'content_cut', sortOrder: 20, featured: true, isActive: true },
      { id: '11111111-1111-4111-8111-111111111103', slug: 'beard-trim', type: 'service', name: 'Beard Trim', category: 'beard', description: 'Sharp cheek & neckline shaping, length balancing, and beard oil finish.', durationMins: 25, pricePaise: 24900, hygieneKitIncluded: true, icon: 'face_retouching_natural', sortOrder: 30, featured: true, isActive: true },
      { id: '11111111-1111-4111-8111-111111111104', slug: 'classic-shave', type: 'service', name: 'Shave', category: 'shave', description: 'Hot-towel close shave with single-use blade and soothing balm.', durationMins: 30, pricePaise: 29900, hygieneKitIncluded: true, icon: 'spa', sortOrder: 40, featured: true, isActive: true },
      { id: '11111111-1111-4111-8111-111111111105', slug: 'express-facial', type: 'service', name: 'Facial', category: 'facial', description: 'Deep cleanse, gentle exfoliation, and hydrating coastal-care mask.', durationMins: 45, pricePaise: 59900, hygieneKitIncluded: true, icon: 'clean_hands', sortOrder: 50, featured: true, isActive: true },
      { id: '11111111-1111-4111-8111-111111111106', slug: 'head-massage', type: 'service', name: 'Head Massage', category: 'massage', description: 'Relaxing 30-min oil head and shoulder massage at home or office.', durationMins: 30, pricePaise: 34900, hygieneKitIncluded: true, icon: 'self_improvement', sortOrder: 60, featured: false, isActive: true },
      { id: '11111111-1111-4111-8111-111111111107', slug: 'kids-haircut', type: 'service', name: 'Kids Haircut', category: 'haircut', description: 'Gentle, patient styling for children under 12 with sanitized kit.', durationMins: 25, pricePaise: 29900, hygieneKitIncluded: true, icon: 'child_care', sortOrder: 70, featured: false, isActive: true }
    ],
    packages: [
      { id: '22222222-2222-4222-8222-222222222201', slug: 'essential-grooming-combo', type: 'package', name: 'Essential Grooming Combo', category: 'packages', description: 'Haircut + Beard Trim + Classic Shave with single-use hygiene kit.', durationMins: 85, pricePaise: 79900, compareAtPaise: 94700, icon: 'inventory_2', items: ['Haircut', 'Beard Trim', 'Classic Shave'], sortOrder: 10, isActive: true },
      { id: '22222222-2222-4222-8222-222222222202', slug: 'complete-refresh-package', type: 'package', name: 'Complete Refresh Package', category: 'packages', description: 'Executive Haircut + Beard Trim + Express Facial at your doorstep.', durationMins: 110, pricePaise: 114900, compareAtPaise: 134700, icon: 'auto_awesome', items: ['Executive Haircut', 'Beard Trim', 'Express Facial'], sortOrder: 20, isActive: true }
    ],
    availability,
    otpRateLimits: [],
    bookings: [],
    bookingStatusEvents: [],
    bookingLocations: [],
    payments: [],
    refunds: [],
    commissions: [],
    notifications: [
      {
        id: 'n-seed-1',
        userId: null,
        bookingId: null,
        channel: 'in_app',
        type: 'announcement',
        title: '3 Verified Barbers Online',
        body: 'Karthik, Vignesh & Prakash are accepting bookings in Puducherry.',
        isRead: false,
        createdAt: now
      },
      {
        id: 'n-seed-2',
        userId: null,
        bookingId: null,
        channel: 'in_app',
        type: 'announcement',
        title: 'Zero-Fee Hygiene Kit',
        body: 'Every doorstep appointment includes a sealed single-use kit.',
        isRead: false,
        createdAt: now
      }
    ],
    complaints: [],
    userConsents: [],
    adminAuditLogs: []
  };
}

let cachedDb = null;

function loadDb() {
  ensureDirs();
  if (cachedDb) return cachedDb;
  if (fs.existsSync(DB_FILE)) {
    try {
      cachedDb = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      return cachedDb;
    } catch {
      // Fall back to recreating seed if file was corrupted
    }
  }
  cachedDb = createInitialSeed();
  saveDb(cachedDb);
  return cachedDb;
}

function saveDb(db = cachedDb) {
  ensureDirs();
  cachedDb = db;
  const tmp = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

function resetDbForTests() {
  cachedDb = createInitialSeed();
  saveDb(cachedDb);
  return cachedDb;
}

module.exports = {
  DB_FILE,
  VAULT_DIR,
  EVIDENCE_DIR,
  loadDb,
  saveDb,
  resetDbForTests
};
