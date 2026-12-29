// Mirrors trimgo/supabase/seed.sql (all monetary values stored in integer paise)
window.TRIMGO_DATA = {
  settings: {
    launchCity: 'Puducherry',
    currency: 'INR',
    defaultTravelFeePaise: 4900,
    hygieneKitFeePaise: 0,
    travelBufferBeforeMins: 15,
    travelBufferAfterMins: 15,
    freeCancelWindowMins: 120,
    lateCancelRefundPct: 50,
    onTheWayCancelRefundPct: 0,
    maxReschedules: 2,
    otpExpirySeconds: 300,
    otpResendCooldownSeconds: 30,
    otpMaxAttempts: 5
  },

  services: [
    {
      id: '11111111-1111-4111-8111-111111111101',
      slug: 'classic-haircut',
      type: 'service',
      name: 'Haircut',
      category: 'haircut',
      description: 'Precision classic cut with neck cleanup and styling finish.',
      durationMins: 35,
      pricePaise: 39900,
      icon: 'content_cut',
      featured: true
    },
    {
      id: '11111111-1111-4111-8111-111111111102',
      slug: 'executive-haircut',
      type: 'service',
      name: 'Executive Haircut',
      category: 'haircut',
      description: 'Tailored fade or scissor cut with wash-style prep and scalp massage.',
      durationMins: 45,
      pricePaise: 49900,
      icon: 'content_cut',
      featured: true
    },
    {
      id: '11111111-1111-4111-8111-111111111103',
      slug: 'beard-trim',
      type: 'service',
      name: 'Beard Trim',
      category: 'beard',
      description: 'Sharp cheek & neckline shaping, length balancing, and beard oil finish.',
      durationMins: 25,
      pricePaise: 24900,
      icon: 'face_retouching_natural',
      featured: true
    },
    {
      id: '11111111-1111-4111-8111-111111111104',
      slug: 'classic-shave',
      type: 'service',
      name: 'Shave',
      category: 'shave',
      description: 'Hot-towel close shave with single-use blade and soothing balm.',
      durationMins: 30,
      pricePaise: 29900,
      icon: 'spa',
      featured: true
    },
    {
      id: '11111111-1111-4111-8111-111111111105',
      slug: 'express-facial',
      type: 'service',
      name: 'Facial',
      category: 'facial',
      description: 'Deep cleanse, gentle exfoliation, and hydrating coastal-care mask.',
      durationMins: 45,
      pricePaise: 59900,
      icon: 'clean_hands',
      featured: true
    },
    {
      id: '11111111-1111-4111-8111-111111111106',
      slug: 'head-massage',
      type: 'service',
      name: 'Head Massage',
      category: 'massage',
      description: 'Relaxing 30-min oil head and shoulder massage at home or office.',
      durationMins: 30,
      pricePaise: 34900,
      icon: 'self_improvement',
      featured: false
    },
    {
      id: '11111111-1111-4111-8111-111111111107',
      slug: 'kids-haircut',
      type: 'service',
      name: 'Kids Haircut',
      category: 'haircut',
      description: 'Gentle, patient styling for children under 12 with sanitized kit.',
      durationMins: 25,
      pricePaise: 29900,
      icon: 'child_care',
      featured: false
    }
  ],

  packages: [
    {
      id: '22222222-2222-4222-8222-222222222201',
      slug: 'essential-grooming-combo',
      type: 'package',
      name: 'Essential Grooming Combo',
      category: 'packages',
      description: 'Haircut + Beard Trim + Classic Shave with single-use hygiene kit.',
      durationMins: 85,
      pricePaise: 79900,
      compareAtPaise: 94700,
      icon: 'inventory_2',
      items: ['Haircut', 'Beard Trim', 'Classic Shave']
    },
    {
      id: '22222222-2222-4222-8222-222222222202',
      slug: 'complete-refresh-package',
      type: 'package',
      name: 'Complete Refresh Package',
      category: 'packages',
      description: 'Executive Haircut + Beard Trim + Express Facial at your doorstep.',
      durationMins: 110,
      pricePaise: 114900,
      compareAtPaise: 134700,
      icon: 'auto_awesome',
      items: ['Executive Haircut', 'Beard Trim', 'Express Facial']
    }
  ],

  // Only verified/approved barbers appear to customers (mirrors RLS rule)
  barbers: [
    {
      id: 'eeeeeeee-0000-4000-8000-000000000001',
      name: 'Karthik Sundaram',
      specialty: 'Fade & Scissor Specialist',
      area: 'White Town',
      distanceKm: 1.2,
      experienceYears: 7,
      rating: 4.9,
      reviewCount: 214,
      online: true,
      nextSlot: 'Today, 4:30 PM',
      phone: '+91 98423 00112',
      photo: '/stitch_trimgo_grooming_platform_design/3._customer_home/images/image_2.png',
      initials: 'KS'
    },
    {
      id: 'eeeeeeee-0000-4000-8000-000000000002',
      name: 'Vignesh Raj',
      specialty: 'Beard Sculpting & Styling',
      area: 'Lawspet',
      distanceKm: 2.8,
      experienceYears: 5,
      rating: 4.8,
      reviewCount: 168,
      online: true,
      nextSlot: 'Today, 5:15 PM',
      phone: '+91 98423 00113',
      photo: null,
      initials: 'VR'
    },
    {
      id: 'eeeeeeee-0000-4000-8000-000000000003',
      name: 'Prakash Mani',
      specialty: 'Classic Cut & Facial',
      area: 'Heritage Town',
      distanceKm: 1.9,
      experienceYears: 10,
      rating: 4.9,
      reviewCount: 310,
      online: true,
      nextSlot: 'Today, 6:00 PM',
      phone: '+91 98423 00114',
      photo: null,
      initials: 'PM'
    }
  ],

  addresses: [
    {
      id: 'dddddddd-0000-4000-8000-000000000001',
      label: 'Home',
      area: 'White Town',
      line: '14 Rue Romain Rolland, Puducherry 605001',
      icon: 'home'
    },
    {
      id: 'dddddddd-0000-4000-8000-000000000002',
      label: 'Office',
      area: 'Anna Nagar',
      line: '42 Kamaraj Salai, Puducherry 605005',
      icon: 'apartment'
    }
  ],

  dates: [
    { id: '2026-12-28', label: 'Today', short: '28 Dec' },
    { id: '2026-12-29', label: 'Tomorrow', short: '29 Dec' },
    { id: '2026-12-30', label: 'Wed', short: '30 Dec' },
    { id: '2026-12-31', label: 'Thu', short: '31 Dec' }
  ],

  timeSlots: [
    { label: '11:30 AM', hour: 11, min: 30, unavailable: false },
    { label: '12:45 PM', hour: 12, min: 45, unavailable: false },
    { label: '4:30 PM', hour: 16, min: 30, unavailable: false },
    { label: '5:15 PM', hour: 17, min: 15, unavailable: false },
    { label: '6:00 PM', hour: 18, min: 0, unavailable: false },
    { label: '6:45 PM', hour: 18, min: 45, unavailable: false },
    { label: '7:30 PM', hour: 19, min: 30, unavailable: false },
    { label: '8:15 PM', hour: 20, min: 15, unavailable: true }
  ],

  paymentMethods: [
    { id: 'upi', label: 'UPI (GPay, PhonePe, BHIM)', sub: 'Instant zero-fee confirmation', icon: 'qr_code_2' },
    { id: 'card', label: 'Credit or Debit Card', sub: 'Visa, Mastercard, RuPay · Processed securely by Razorpay', icon: 'credit_card' },
    { id: 'wallet', label: 'Paytm / PhonePe Wallet', sub: 'One-tap wallet debit', icon: 'account_balance_wallet' },
    { id: 'cash', label: 'Cash After Service', sub: 'Pay directly once grooming is complete', icon: 'payments' }
  ]
};
