import type { AppLanguage } from './languages';

export interface SiteUiStrings {
  nav: {
    howItWorks: string;
    parts3d: string;
    categories: string;
    liveNetwork: string;
    buyerSupplier: string;
    logIn: string;
    getStarted: string;
    openConsole: string;
  };
  intro: {
    coords: string;
    caption: string;
    skip: string;
  };
  hero: {
    eyebrowBrand: string;
    eyebrowTag: string;
    subLabel: string;
    line1: string;
    line2: string;
    subtitleLine1: string;
    subtitleLine2: string;
    pill1Title: string;
    pill1Sub: string;
    pill2Title: string;
    pill2Sub: string;
    pill3Title: string;
    pill3Sub: string;
    ctaPrimary: string;
    ctaSecondary: string;
  };
  orbital: {
    overviewOn: string;
    overviewOff: string;
    partCodeLabel: string;
    leadTimeLabel: string;
    verifiedStockLabel: string;
    demoNote: string;
    notAvailable: string;
    askBuyerAi: string;
    inspectSpecs: string;
    hideSpecs: string;
    exploreCue: string;
  };
  metrics: {
    badge: string;
    card1Val: string;
    card1Label: string;
    card2Val: string;
    card2Label: string;
    card3Val: string;
    card3Label: string;
    card4Val: string;
    card4Label: string;
  };
  categoriesSection: {
    heading: string;
    subtitle: string;
    actionHint: string;
    items: readonly { id: string; title: string; subtitle: string; query: string }[];
  };
  rolesSection: {
    heading: string;
    subtitle: string;
    buyerTitle: string;
    buyerBadge: string;
    buyerFeatures: readonly string[];
    buyerCta: string;
    supplierTitle: string;
    supplierBadge: string;
    supplierFeatures: readonly string[];
    supplierCta: string;
  };
  radarSection: {
    heading: string;
    subtitle: string;
    istLabel: string;
    statusSim: string;
    modeLive: string;
    modeSim: string;
    radiusLabel: string;
    hubsHeading: string;
    dataNotice: string;
    verifiedCountLabel: string;
    avgDispatchLabel: string;
  };
  factorySection: {
    heading: string;
    subtitle: string;
  };
  footer: {
    tagline: string;
    colPlatform: string;
    colCapabilities: string;
    colContact: string;
    linkHowItWorks: string;
    linkBuyerPlatform: string;
    linkSupplierPlatform: string;
    cap1: string;
    cap2: string;
    cap3: string;
    cap4: string;
    hubCity: string;
    hubNote: string;
    copyright: string;
  };
  buyerDashboard: {
    title: string;
    overviewHeading: string;
    kpiEnquiries: string;
    kpiEnquiriesHelper: string;
    kpiSuppliers: string;
    kpiSuppliersHelper: string;
    kpiQuotations: string;
    kpiQuotationsHelper: string;
    kpiOrders: string;
    kpiOrdersHelper: string;
    agentHeading: string;
    agentDesc: string;
    agentPlaceholder: string;
    attachPhoto: string;
    askAiButton: string;
  };
  locationBar: {
    locationLabel: string;
    notSelected: string;
    useCurrentLocation: string;
    detecting: string;
    setCoordinates: string;
    hideCoordinates: string;
    deliveryAddress: string;
    hideAddress: string;
    clear: string;
    privacyInfoAria: string;
  };
}

export const SITE_UI_STRINGS: Record<AppLanguage, SiteUiStrings> = {
  'en-IN': {
    nav: {
      howItWorks: 'How It Works',
      parts3d: '3D Parts',
      categories: 'Categories',
      liveNetwork: 'Live Network',
      buyerSupplier: 'Buyer & Supplier',
      logIn: 'Log In',
      getStarted: 'Get Started',
      openConsole: 'Open Console',
    },
    intro: {
      coords: 'Industrial Hub, Nagpur • 21.1458° N, 79.0882° E',
      caption: 'Industrial Spare Parts. Zero Downtime.',
      skip: 'Skip Intro',
    },
    hero: {
      eyebrowBrand: 'PARTBRIDGE AI',
      eyebrowTag: 'Intelligent Industrial Procurement',
      subLabel: '— AI-POWERED SPARE-PARTS NETWORK',
      line1: 'INDUSTRIAL SPARE PARTS.',
      line2: 'ZERO DOWNTIME.',
      subtitleLine1: 'Identify spares by part number, machine model, or photo through AI.',
      subtitleLine2: 'Connect directly with regional MIDC & industrial suppliers for rapid RFQs.',
      pill1Title: 'Nagpur MIDC Verified',
      pill1Sub: 'Part no., model or photo',
      pill2Title: '9-Language AI Voice',
      pill2Sub: 'EN, Marathi, Telugu, Hindi',
      pill3Title: 'Regional Network',
      pill3Sub: 'Factory & MIDC corridor workflow',
      ctaPrimary: 'Start Sourcing →',
      ctaSecondary: 'Explore 3D Parts',
    },
    orbital: {
      overviewOn: 'Orbital Overview',
      overviewOff: 'Single Part View',
      partCodeLabel: 'Part Code',
      leadTimeLabel: 'Lead Time',
      verifiedStockLabel: 'Verified Stock',
      demoNote: 'Demo Specification',
      notAvailable: 'Data Not Available',
      askBuyerAi: 'Ask Buyer AI →',
      inspectSpecs: 'Inspect 3D Specs',
      hideSpecs: 'Hide 3D Specs',
      exploreCue: 'DRAG OR CLICK ORBIT TO EXPLORE',
    },
    metrics: {
      badge: 'Illustrative Preview • Platform Architecture Benchmarks',
      card1Val: '10,000+',
      card1Label: 'Indexed Spare Parts (Demo Target)',
      card2Val: '500+',
      card2Label: 'Supplier Network Capacity (Demo)',
      card3Val: '4',
      card3Label: 'Supported Indian Languages',
      card4Val: '< 2 min',
      card4Label: 'AI Quote Routing Workflow (Demo)',
    },
    categoriesSection: {
      heading: 'Industrial Spare-Parts Categories',
      subtitle: 'Select a category to jump directly into the Buyer AI spare-parts discovery workflow.',
      actionHint: 'Source with Buyer AI →',
      items: [
        { id: 'bearings', title: 'Bearings & Seals', subtitle: 'Deep-groove, angular, shaft seals', query: 'SKF 6205 bearing' },
        { id: 'motors', title: 'Motors & Drives', subtitle: '3-phase AC induction, VFDs, stators', query: '3-Phase AC Induction Motor 15kW' },
        { id: 'hydraulics', title: 'Hydraulics & Pneumatics', subtitle: 'Axial pumps, valves, actuators', query: 'High-Pressure Axial Piston Pump' },
        { id: 'gears', title: 'Gears & Transmission', subtitle: 'Helical gearboxes, spur drives, shafts', query: 'CNC Helical Gearbox Assembly' },
        { id: 'sensors', title: 'Sensors & Automation', subtitle: 'Proximity switches, encoders, PLC spares', query: 'Industrial Inductive Proximity Sensor' },
      ],
    },
    rolesSection: {
      heading: 'Built for Industrial Buyers & Suppliers',
      subtitle: 'Dedicated workspaces keep enquiries, private inventories, and quotations cleanly isolated.',
      buyerTitle: 'For Industrial Buyers',
      buyerBadge: 'BUYER WORKSPACE',
      buyerFeatures: [
        'Upload part photo or enter part / model number',
        'Compare nearby supplier quotes side by side',
        'AI voice & multilingual chat follow-ups',
        'Track procurement requests & confirmed orders',
      ],
      buyerCta: 'Enter Buyer Workspace →',
      supplierTitle: 'For Verified Suppliers',
      supplierBadge: 'SUPPLIER WORKSPACE',
      supplierFeatures: [
        'Receive qualified, structured buyer RFQs',
        'Reduce unnecessary cold calls via opt-in consent',
        'Automated private catalogue matching',
        'Direct tenant-isolated buyer connections',
      ],
      supplierCta: 'Enter Supplier Workspace →',
    },
    radarSection: {
      heading: 'Nagpur Industrial Corridor Radar',
      subtitle: 'Illustrative distance geometry across major industrial zones calculated using live Haversine coordinates.',
      istLabel: 'INDIAN STANDARD TIME',
      statusSim: 'Demo Simulation • Illustrative Hub Geometry',
      modeLive: 'Signed-In Live Feed',
      modeSim: 'Simulate Flow',
      radiusLabel: 'Search Radius',
      hubsHeading: 'Nearest Corridor Hubs (Illustrative)',
      dataNotice: 'Demo Simulation — Log in to a buyer account to query active supplier listings.',
      verifiedCountLabel: 'Active Supplier Records',
      avgDispatchLabel: 'Estimated Transit Preview',
    },
    factorySection: {
      heading: 'Inside Modern Manufacturing Corridors',
      subtitle: 'Real production floors, robotic assembly cells, CNC bays, and organized spare-parts warehousing.',
    },
    footer: {
      tagline: 'Industrial spare-parts discovery, AI workflow automation, and regional supplier connectivity.',
      colPlatform: 'Platform',
      colCapabilities: 'Capabilities & Languages',
      colContact: 'Industrial Hub',
      linkHowItWorks: 'How It Works',
      linkBuyerPlatform: 'Buyer Platform',
      linkSupplierPlatform: 'Supplier Platform',
      cap1: 'AI Part Discovery',
      cap2: 'Supplier Matching',
      cap3: 'Voice & Chat AI',
      cap4: 'English, Marathi, Telugu & Hindi',
      hubCity: 'Nagpur Industrial Region, Maharashtra, India',
      hubNote: 'Sign in inside the workspace for company-verified communication.',
      copyright: '© PARTBRIDGE AI. Industrial Spare-Parts Procurement Platform.',
    },
    buyerDashboard: {
      title: 'Buyer Overview',
      overviewHeading: 'Procurement Overview',
      kpiEnquiries: 'Total Enquiries',
      kpiEnquiriesHelper: 'Your submitted requirements',
      kpiSuppliers: 'Suppliers Contacted',
      kpiSuppliersHelper: 'Suppliers with an RFQ record',
      kpiQuotations: 'Issued Quotations',
      kpiQuotationsHelper: 'Supplier-confirmed offers',
      kpiOrders: 'Orders',
      kpiOrdersHelper: 'Purchase order requests',
      agentHeading: 'Ask Buyer AI Agent',
      agentDesc: 'Enter a part number or machine model, describe your requirement, and attach a photo if helpful.',
      agentPlaceholder: 'Enter model number or part requirement...',
      attachPhoto: 'Attach photo',
      askAiButton: 'Ask AI Agent',
    },
    locationBar: {
      locationLabel: 'Location:',
      notSelected: 'Not selected',
      useCurrentLocation: 'Use Current Location',
      detecting: 'Detecting...',
      setCoordinates: 'Set Coordinates',
      hideCoordinates: 'Hide Coordinates',
      deliveryAddress: 'Delivery Address',
      hideAddress: 'Hide Address',
      clear: 'Clear',
      privacyInfoAria: 'Location privacy information',
    },
  },
  'mr-IN': {
    nav: {
      howItWorks: 'कार्यपद्धती',
      parts3d: '3D पार्ट्स',
      categories: 'श्रेण्या',
      liveNetwork: 'नेटवर्क रडार',
      buyerSupplier: 'खरेदीदार व पुरवठादार',
      logIn: 'लॉगिन',
      getStarted: 'सुरू करा',
      openConsole: 'कन्सोल उघडा',
    },
    intro: {
      coords: 'इंडस्ट्रियल हब, नागपूर • 21.1458° N, 79.0882° E',
      caption: 'औद्योगिक स्पेअर पार्ट्स. शून्य डाउनटाइम.',
      skip: 'इंट्रो वगळा',
    },
    hero: {
      eyebrowBrand: 'PARTBRIDGE AI',
      eyebrowTag: 'स्मार्ट औद्योगिक खरेदी',
      subLabel: '— AI-संचालित स्पेअर-पार्ट्स नेटवर्क',
      line1: 'महत्त्वाचे पार्ट्स शोधा.',
      line2: 'मशीन डाउनटाइम शून्य ठेवा.',
      subtitleLine1: 'AI द्वारे पार्ट नंबर, मशीन मॉडेल किंवा फोटोवरून स्पेअर पार्ट्स ओळखा.',
      subtitleLine2: 'त्वरित RFQ साठी जवळच्या MIDC व औद्योगिक पुरवठादारांशी जोडा.',
      pill1Title: 'AI पार्ट इनटेक',
      pill1Sub: 'पार्ट क्र., मॉडेल किंवा फोटो',
      pill2Title: '४ भारतीय भाषा',
      pill2Sub: 'EN, मराठी, तेलुगू, हिंदी',
      pill3Title: 'प्रादेशिक नेटवर्क',
      pill3Sub: 'कारखाना व MIDC कार्यप्रवाह',
      ctaPrimary: 'खरेदी सुरू करा →',
      ctaSecondary: '3D पार्ट्स पहा',
    },
    orbital: {
      overviewOn: 'ऑर्बिटल आढावा',
      overviewOff: 'सिंगल पार्ट व्ह्यू',
      partCodeLabel: 'पार्ट कोड',
      leadTimeLabel: 'लीड टाइम',
      verifiedStockLabel: 'सत्यापित स्टॉक',
      demoNote: 'डेमो तपशील',
      notAvailable: 'माहिती उपलब्ध नाही',
      askBuyerAi: 'Buyer AI ला विचारा →',
      inspectSpecs: '3D तपशील पहा',
      hideSpecs: 'तपशील लपवा',
      exploreCue: 'पाहण्यासाठी ड्रॅग किंवा ऑर्बिट क्लिक करा',
    },
    metrics: {
      badge: 'प्रात्यक्षिक आढावा • प्लॅटफॉर्म क्षमता दर्शक',
      card1Val: '10,000+',
      card1Label: 'नोंदवलेले स्पेअर पार्ट्स (डेमो लक्ष्य)',
      card2Val: '500+',
      card2Label: 'पुरवठादार नेटवर्क क्षमता (डेमो)',
      card3Val: '4',
      card3Label: 'सपोर्टेड भारतीय भाषा',
      card4Val: '< 2 min',
      card4Label: 'AI कोटेशन राउटिंग (डेमो)',
    },
    categoriesSection: {
      heading: 'औद्योगिक स्पेअर-पार्ट्स श्रेण्या',
      subtitle: 'थेट Buyer AI पार्ट शोध सुरू करण्यासाठी श्रेणी निवडा.',
      actionHint: 'Buyer AI सह शोधा →',
      items: [
        { id: 'bearings', title: 'बेअरिंग्ज व सील्स', subtitle: 'डीप-ग्रूव्ह, अँग्युलर व शाफ्ट सील्स', query: 'SKF 6205 bearing' },
        { id: 'motors', title: 'मोटर्स व ड्राइव्हज', subtitle: '३-फेज AC इंडक्शन व VFD स्पेअर्स', query: '3-Phase AC Induction Motor 15kW' },
        { id: 'hydraulics', title: 'हायड्रॉलिक्स व न्यूमॅटिक्स', subtitle: 'अ‍ॅक्सियल पंप, व्हॉल्व्ह व अ‍ॅक्च्युएटर्स', query: 'High-Pressure Axial Piston Pump' },
        { id: 'gears', title: 'गिअर्स व ट्रान्समिशन', subtitle: 'हेलिकल गिअरबॉक्स, स्पर व शाफ्ट्स', query: 'CNC Helical Gearbox Assembly' },
        { id: 'sensors', title: 'सेन्सर्स व ऑटोमेशन', subtitle: 'प्रॉक्सिमिटी स्विचेस व PLC पार्ट्स', query: 'Industrial Inductive Proximity Sensor' },
      ],
    },
    rolesSection: {
      heading: 'औद्योगिक खरेदीदार व पुरवठादारांसाठी निर्मित',
      subtitle: 'स्वतंत्र कन्सोलमुळे चौकशी, खाजगी इन्व्हेंटरी आणि कोटेशन्स सुरक्षित राहतात.',
      buyerTitle: 'औद्योगिक खरेदीदारांसाठी',
      buyerBadge: 'खरेदीदार कार्यक्षेत्र',
      buyerFeatures: [
        'पार्ट फोटो अपलोड करा किंवा मॉडेल नंबर लिहा',
        'जवळच्या पुरवठादारांची कोटेशन्स तुलना करा',
        'AI व्हॉइस व चॅट फॉलो-अप सहाय्य',
        'खरेदी विनंत्या व ऑर्डर्स ट्रॅक करा',
      ],
      buyerCta: 'खरेदीदार कन्सोल उघडा →',
      supplierTitle: 'सत्यापित पुरवठादारांसाठी',
      supplierBadge: 'पुरवठादार कार्यक्षेत्र',
      supplierFeatures: [
        'योग्य व स्पष्ट खरेदीदार RFQ मिळवा',
        'संमती-आधारित कॉलिंगमुळे अनावश्यक कॉल्स कमी करा',
        'स्वयंचलित खाजगी कॅटलॉग मॅचिंग',
        'खरेदीदारांशी थेट सुरक्षित संपर्क',
      ],
      supplierCta: 'पुरवठादार कन्सोल उघडा →',
    },
    radarSection: {
      heading: 'नागपूर औद्योगिक कॉरिडॉर रडार',
      subtitle: 'नागपूरच्या प्रमुख औद्योगिक हबमधील अंतर गणना (Haversine सूत्रानुसार प्रात्यक्षिक).',
      istLabel: 'भारतीय प्रमाण वेळ',
      statusSim: 'डेमो सिम्युलेशन • प्रात्यक्षिक हब नकाशा',
      modeLive: 'लॉगिन नंतर थेट डेटा',
      modeSim: 'सिम्युलेट फ्लो',
      radiusLabel: 'शोध त्रिज्या',
      hubsHeading: 'जवळचे औद्योगिक हब (प्रात्यक्षिक)',
      dataNotice: 'डेमो सिम्युलेशन — सक्रिय पुरवठादार यादी पाहण्यासाठी खरेदीदार खात्यात लॉगिन करा.',
      verifiedCountLabel: 'सक्रिय पुरवठादार नोंदी',
      avgDispatchLabel: 'अंदाजे प्रवास वेळ (डेमो)',
    },
    factorySection: {
      heading: 'आधुनिक उत्पादन कारखान्यांचे जग',
      subtitle: 'रोबोटिक असेंब्ली लाइन्स, CNC मशीनिंग आणि सुव्यवस्थित स्पेअर-पार्ट्स गोदामे.',
    },
    footer: {
      tagline: 'औद्योगिक स्पेअर-पार्ट्स शोध, AI कार्यप्रवाह आणि प्रादेशिक पुरवठादार जोडणी.',
      colPlatform: 'प्लॅटफॉर्म',
      colCapabilities: 'क्षमता व भाषा',
      colContact: 'औद्योगिक केंद्र',
      linkHowItWorks: 'कार्यपद्धती',
      linkBuyerPlatform: 'खरेदीदार प्लॅटफॉर्म',
      linkSupplierPlatform: 'पुरवठादार प्लॅटफॉर्म',
      cap1: 'AI पार्ट शोध',
      cap2: 'पुरवठादार मॅचिंग',
      cap3: 'व्हॉइस व चॅट AI',
      cap4: 'इंग्रजी, मराठी, तेलुगू व हिंदी',
      hubCity: 'नागपूर औद्योगिक प्रदेश, महाराष्ट्र, भारत',
      hubNote: 'सत्यापित संपर्कासाठी कृपया आपल्या खात्यात लॉगिन करा.',
      copyright: '© PARTBRIDGE AI. औद्योगिक स्पेअर-पार्ट्स खरेदी प्लॅटफॉर्म.',
    },
    buyerDashboard: {
      title: 'खरेदीदार आढावा',
      overviewHeading: 'खरेदी आढावा',
      kpiEnquiries: 'एकूण चौकशी',
      kpiEnquiriesHelper: 'तुमच्या नोंदवलेल्या गरजा',
      kpiSuppliers: 'संपर्क साधलेले पुरवठादार',
      kpiSuppliersHelper: 'RFQ नोंदी असलेले पुरवठादार',
      kpiQuotations: 'प्राप्त कोटेशन्स',
      kpiQuotationsHelper: 'पुरवठादाराने पुष्टी केलेले दर',
      kpiOrders: 'ऑर्डर्स',
      kpiOrdersHelper: 'खरेदी ऑर्डर विनंत्या',
      agentHeading: 'खरेदीदार AI एजंटला विचारा',
      agentDesc: 'पार्ट नंबर किंवा मशीन मॉडेल लिहा, गरज स्पष्ट करा आणि आवश्यक असल्यास फोटो जोडा.',
      agentPlaceholder: 'मॉडेल नंबर किंवा पार्टची आवश्यकता लिहा...',
      attachPhoto: 'फोटो जोडा',
      askAiButton: 'AI एजंटला विचारा',
    },
    locationBar: {
      locationLabel: 'स्थान:',
      notSelected: 'निवडलेले नाही',
      useCurrentLocation: 'सध्याचे स्थान वापरा',
      detecting: 'शोधत आहे...',
      setCoordinates: 'निर्देशांक सेट करा',
      hideCoordinates: 'निर्देशांक लपवा',
      deliveryAddress: 'वितरण पत्ता',
      hideAddress: 'पत्ता लपवा',
      clear: 'साफ करा',
      privacyInfoAria: 'स्थान गोपनीयता माहिती',
    },
  },
  'te-IN': {
    nav: {
      howItWorks: 'పని విధానం',
      parts3d: '3D పార్ట్స్',
      categories: 'వర్గాలు',
      liveNetwork: 'లైవ్ నెట్‌వర్క్',
      buyerSupplier: 'కొనుగోలు & సరఫరా',
      logIn: 'లాగిన్',
      getStarted: 'ప్రారంభించండి',
      openConsole: 'కన్సోల్ తెరవండి',
    },
    intro: {
      coords: 'ఇండస్ట్రియల్ హబ్, నాగ్‌పూర్ • 21.1458° N, 79.0882° E',
      caption: 'పారిశ్రామిక స్పేర్ పార్ట్స్. జీరో డౌన్‌టైమ్.',
      skip: 'ఇంట్రో దాటవేయి',
    },
    hero: {
      eyebrowBrand: 'PARTBRIDGE AI',
      eyebrowTag: 'తెలివైన పారిశ్రామిక సేకరణ',
      subLabel: '— AI-ఆధారిత స్పేర్-పార్ట్స్ నెట్‌వర్క్',
      line1: 'ముఖ్యమైన పార్ట్స్ పొందండి.',
      line2: 'మెషిన్ డౌన్‌టైమ్ సున్నా చేయండి.',
      subtitleLine1: 'AI ద్వారా పార్ట్ నంబర్, మెషిన్ మోడల్ లేదా ఫోటోతో స్పేర్ పార్ట్ గుర్తించండి.',
      subtitleLine2: 'వేగవంతమైన RFQల కోసం MIDC & పారిశ్రామిక సరఫరాదారులతో కనెక్ట్ అవ్వండి.',
      pill1Title: 'AI పార్ట్ ఇన్‌టేక్',
      pill1Sub: 'పార్ట్ నం., మోడల్ లేదా ఫోటో',
      pill2Title: '4 భారతీయ భాషలు',
      pill2Sub: 'EN, మరాఠీ, తెలుగు, హిందీ',
      pill3Title: 'ప్రాంతీయ నెట్‌వర్క్',
      pill3Sub: 'ఫ్యాక్టరీ & MIDC వర్క్‌ఫ్లో',
      ctaPrimary: 'సోర్సింగ్ ప్రారంభించండి →',
      ctaSecondary: '3D పార్ట్స్ చూడండి',
    },
    orbital: {
      overviewOn: 'ఆర్బిటల్ అవలోకనం',
      overviewOff: 'సింగిల్ పార్ట్ వ్యూ',
      partCodeLabel: 'పార్ట్ కోడ్',
      leadTimeLabel: 'లీడ్ టైమ్',
      verifiedStockLabel: 'ధృవీకరించిన స్టాక్',
      demoNote: 'డెమో స్పెసిఫికేషన్',
      notAvailable: 'సమాచారం అందుబాటులో లేదు',
      askBuyerAi: 'Buyer AI ని అడగండి →',
      inspectSpecs: '3D వివరాలు చూడండి',
      hideSpecs: 'వివరాలు దాచండి',
      exploreCue: 'చూడటానికి ఆర్బిట్‌ను డ్రాగ్ లేదా క్లిక్ చేయండి',
    },
    metrics: {
      badge: 'ఉదాహరణ ప్రివ్యూ • ప్లాట్‌ఫారమ్ సామర్థ్య సూచికలు',
      card1Val: '10,000+',
      card1Label: 'ఇండెక్స్ చేసిన పార్ట్స్ (డెమో లక్ష్యం)',
      card2Val: '500+',
      card2Label: 'సరఫరా నెట్‌వర్క్ సామర్థ్యం (డెమో)',
      card3Val: '4',
      card3Label: 'భారతీయ భాషల మద్దతు',
      card4Val: '< 2 min',
      card4Label: 'AI కోట్ రూటింగ్ (డెమో)',
    },
    categoriesSection: {
      heading: 'పారిశ్రామిక స్పేర్-పార్ట్స్ వర్గాలు',
      subtitle: 'నేరుగా Buyer AI శోధనలో ప్రవేశించడానికి ఒక వర్గాన్ని ఎంచుకోండి.',
      actionHint: 'Buyer AI తో వెతకండి →',
      items: [
        { id: 'bearings', title: 'బేరింగ్‌లు & సీల్స్', subtitle: 'డీప్-గ్రూవ్, యాంగ్యులర్, షాఫ్ట్ సీల్స్', query: 'SKF 6205 bearing' },
        { id: 'motors', title: 'మోటార్లు & డ్రైవ్స్', subtitle: '3-ఫేజ్ AC ఇండక్షన్, VFD స్పేర్స్', query: '3-Phase AC Induction Motor 15kW' },
        { id: 'hydraulics', title: 'హైడ్రాలిక్స్ & న్యూమ్యాటిక్స్', subtitle: 'యాక్సియల్ పంపులు, వాల్వ్స్, యాక్యుయేటర్లు', query: 'High-Pressure Axial Piston Pump' },
        { id: 'gears', title: 'గేర్లు & ట్రాన్స్‌మిషన్', subtitle: 'హెలికల్ గేర్‌బాక్స్, స్పర్ డ్రైవ్స్', query: 'CNC Helical Gearbox Assembly' },
        { id: 'sensors', title: 'సెన్సార్లు & ఆటోమేషన్', subtitle: 'ప్రాక్సిమిటీ స్విచ్‌లు, PLC స్పేర్స్', query: 'Industrial Inductive Proximity Sensor' },
      ],
    },
    rolesSection: {
      heading: 'కొనుగోలుదారులు & సరఫరాదారుల కోసం నిర్మించబడింది',
      subtitle: 'ప్రత్యేక వర్క్‌స్పేస్‌లు ఎంక్వైరీలు, ప్రైవేట్ స్టాక్ మరియు కొటేషన్లను సురక్షితంగా ఉంచుతాయి.',
      buyerTitle: 'పారిశ్రామిక కొనుగోలుదారులకు',
      buyerBadge: 'బయ్యర్ వర్క్‌స్పేస్',
      buyerFeatures: [
        'పార్ట్ ఫోటో అప్‌లోడ్ చేయండి లేదా నంబర్ నమోదు చేయండి',
        'సమీప సరఫరాదారుల కొటేషన్లను పోల్చండి',
        'AI వాయిస్ & బహుభాషా చాట్ సహాయం',
        'కొనుగోలు ఆర్డర్లను ట్రాక్ చేయండి',
      ],
      buyerCta: 'బయ్యర్ వర్క్‌స్పేస్ తెరవండి →',
      supplierTitle: 'ధృవీకరించబడిన సరఫరాదారులకు',
      supplierBadge: 'సరఫరాదారు వర్క్‌స్పేస్',
      supplierFeatures: [
        'స్పష్టమైన కొనుగోలుదారు RFQలను పొందండి',
        'సమ్మతి ఆధారిత కాల్స్‌తో అనవసర కాల్స్ తగ్గించండి',
        'ఆటోమేటిక్ క్యాటలాగ్ మ్యాచింగ్',
        'కొనుగోలుదారులతో నేరుగా సురక్షిత కనెక్షన్',
      ],
      supplierCta: 'సరఫరాదారు కన్సోల్ తెరవండి →',
    },
    radarSection: {
      heading: 'నాగ్‌పూర్ ఇండస్ట్రియల్ కారిడార్ రాడార్',
      subtitle: 'ప్రధాన పారిశ్రామిక కేంద్రాల మధ్య హావర్సిన్ దూర గణన (డెమో సిమ్యులేషన్).',
      istLabel: 'భారత ప్రామాణిక సమయం',
      statusSim: 'డెమో సిమ్యులేషన్ • ఉదాహరణ మ్యాప్',
      modeLive: 'లాగిన్ తర్వాత లైవ్ ఫీడ్',
      modeSim: 'సిమ్యులేట్ ఫ్లో',
      radiusLabel: 'శోధన వ్యాసార్థం',
      hubsHeading: 'సమీప కారిడార్ హబ్‌లు (డెమో)',
      dataNotice: 'డెమో సిమ్యులేషన్ — యాక్టివ్ సరఫరాదారుల కోసం కొనుగోలుదారు ఖాతాలో లాగిన్ అవ్వండి.',
      verifiedCountLabel: 'యాక్టివ్ సరఫరా రికార్డులు',
      avgDispatchLabel: 'అంచనా ప్రయాణ సమయం (డెమో)',
    },
    factorySection: {
      heading: 'ఆధునిక తయారీ కారిడార్లలో',
      subtitle: 'నిజమైన ఉత్పత్తి విభాగాలు, రోబోటిక్ అసెంబ్లీ, CNC మెషీనింగ్ మరియు గిడ్డంగులు.',
    },
    footer: {
      tagline: 'పారిశ్రామిక స్పేర్-పార్ట్స్ అన్వేషణ, AI వర్క్‌ఫ్లో మరియు ప్రాంతీయ సరఫరా అనుసంధానం.',
      colPlatform: 'ప్లాట్‌ఫారమ్',
      colCapabilities: 'సామర్థ్యాలు & భాషలు',
      colContact: 'ఇండస్ట్రియల్ హబ్',
      linkHowItWorks: 'పని విధానం',
      linkBuyerPlatform: 'బయ్యర్ ప్లాట్‌ఫారమ్',
      linkSupplierPlatform: 'సరఫరాదారు ప్లాట్‌ఫారమ్',
      cap1: 'AI పార్ట్ గుర్తింపు',
      cap2: 'సరఫరాదారుల మ్యాచింగ్',
      cap3: 'వాయిస్ & చాట్ AI',
      cap4: 'ఇంగ్లీష్, మరాఠీ, తెలుగు & హిందీ',
      hubCity: 'నాగ్‌పూర్ పారిశ్రామిక ప్రాంతం, మహారాష్ట్ర, భారతదేశం',
      hubNote: 'ధృవీకరించబడిన కమ్యూనికేషన్ కోసం దయచేసి సైన్ ఇన్ చేయండి.',
      copyright: '© PARTBRIDGE AI. పారిశ్రామిక స్పేర్-పార్ట్స్ సేకరణ వేదిక.',
    },
    buyerDashboard: {
      title: 'బయ్యర్ ఓవర్‌వ్యూ',
      overviewHeading: 'సేకరణ అవలోకనం',
      kpiEnquiries: 'మొత్తం ఎంక్వైరీలు',
      kpiEnquiriesHelper: 'మీరు సమర్పించిన అవసరాలు',
      kpiSuppliers: 'సంప్రదించిన సరఫరాదారులు',
      kpiSuppliersHelper: 'RFQ రికార్డు ఉన్న సరఫరాదారులు',
      kpiQuotations: 'జారీ చేసిన కొటేషన్లు',
      kpiQuotationsHelper: 'సరఫరాదారు ధృవీకరించిన ధరలు',
      kpiOrders: 'ఆర్డర్లు',
      kpiOrdersHelper: 'కొనుగోలు ఆర్డర్ అభ్యర్థనలు',
      agentHeading: 'బయ్యర్ AI ఏజెంట్‌ని అడగండి',
      agentDesc: 'పార్ట్ నంబర్ లేదా మెషిన్ మోడల్ నమోదు చేసి, అవసరాన్ని వివరించండి లేదా ఫోటో జత చేయండి.',
      agentPlaceholder: 'మోడల్ నంబర్ లేదా పార్ట్ అవసరాన్ని నమోదు చేయండి...',
      attachPhoto: 'ఫోటో జత చేయండి',
      askAiButton: 'AI ఏజెంట్‌ని అడగండి',
    },
    locationBar: {
      locationLabel: 'స్థానం:',
      notSelected: 'ఎంపిక చేయలేదు',
      useCurrentLocation: 'ప్రస్తుత స్థానాన్ని ఉపయోగించండి',
      detecting: 'గుర్తిస్తోంది...',
      setCoordinates: 'కోఆర్డినేట్లు సెట్ చేయండి',
      hideCoordinates: 'కోఆర్డినేట్లు దాచండి',
      deliveryAddress: 'డెలివరీ చిరునామా',
      hideAddress: 'చిరునామా దాచండి',
      clear: 'క్లియర్',
      privacyInfoAria: 'స్థాన గోప్యత సమాచారం',
    },
  },
  'hi-IN': {
    nav: {
      howItWorks: 'कैसे काम करता है',
      parts3d: '3D पार्ट्स',
      categories: 'श्रेणियां',
      liveNetwork: 'लाइव नेटवर्क',
      buyerSupplier: 'खरीदार व आपूर्तिकर्ता',
      logIn: 'लॉग इन',
      getStarted: 'शुरू करें',
      openConsole: 'कंसोल खोलें',
    },
    intro: {
      coords: 'इंडस्ट्रियल हब, नागपुर • 21.1458° N, 79.0882° E',
      caption: 'औद्योगिक स्पेयर पार्ट्स। शून्य डाउनटाइम।',
      skip: 'इंट्रो छोड़ें',
    },
    hero: {
      eyebrowBrand: 'PARTBRIDGE AI',
      eyebrowTag: 'स्मार्ट औद्योगिक खरीद',
      subLabel: '— AI-संचालित स्पेयर-पार्ट्स नेटवर्क',
      line1: 'महत्वपूर्ण पुर्जे खोजें।',
      line2: 'शून्य मशीन डाउनटाइम।',
      subtitleLine1: 'AI द्वारा पार्ट नंबर, मशीन मॉडल या फोटो से स्पेयर पार्ट्स पहचानें।',
      subtitleLine2: 'तेज़ RFQ के लिए नजदीकी MIDC और औद्योगिक आपूर्तिकर्ताओं से जुड़ें।',
      pill1Title: 'AI पार्ट इनटेक',
      pill1Sub: 'पार्ट नं., मॉडल या फोटो',
      pill2Title: '4 भारतीय भाषाएं',
      pill2Sub: 'EN, मराठी, तेलुगू, हिन्दी',
      pill3Title: 'क्षेत्रीय नेटवर्क',
      pill3Sub: 'फैक्टरी व MIDC कॉरिडोर फ्लो',
      ctaPrimary: 'सोर्सिंग शुरू करें →',
      ctaSecondary: '3D पार्ट्स देखें',
    },
    orbital: {
      overviewOn: 'ऑर्बिटल ओवरव्यू',
      overviewOff: 'सिंगल पार्ट व्यू',
      partCodeLabel: 'पार्ट कोड',
      leadTimeLabel: 'लीड टाइम',
      verifiedStockLabel: 'सत्यापित स्टॉक',
      demoNote: 'डेमो विवरण',
      notAvailable: 'डेटा उपलब्ध नहीं',
      askBuyerAi: 'Buyer AI से पूछें →',
      inspectSpecs: '3D विवरण देखें',
      hideSpecs: 'विवरण छुपाएं',
      exploreCue: 'देखने के लिए ऑर्बिट ड्रैग या क्लिक करें',
    },
    metrics: {
      badge: 'उदाहरण पूर्वावलोकन • प्लेटफॉर्म क्षमता मानक',
      card1Val: '10,000+',
      card1Label: 'सूचीबद्ध स्पेयर पार्ट्स (डेमो लक्ष्य)',
      card2Val: '500+',
      card2Label: 'आपूर्तिकर्ता नेटवर्क क्षमता (डेमो)',
      card3Val: '4',
      card3Label: 'भारतीय भाषा समर्थन',
      card4Val: '< 2 min',
      card4Label: 'AI कोट रूटिंग फ्लो (डेमो)',
    },
    categoriesSection: {
      heading: 'औद्योगिक स्पेयर-पार्ट्स श्रेणियां',
      subtitle: 'सीधे Buyer AI खोज वर्कफ़्लो में जाने के लिए कोई श्रेणी चुनें।',
      actionHint: 'Buyer AI से खोजें →',
      items: [
        { id: 'bearings', title: 'बेयरिंग व सील्स', subtitle: 'डीप-ग्रूव, एंगुलर और शाफ्ट सील्स', query: 'SKF 6205 bearing' },
        { id: 'motors', title: 'मोटर व ड्राइव्स', subtitle: '3-फेज AC इंडक्शन व VFD पुर्जे', query: '3-Phase AC Induction Motor 15kW' },
        { id: 'hydraulics', title: 'हाइड्रॉलिक्स व न्यूमैटिक्स', subtitle: 'एक्सियल पंप, वाल्व, एक्चुएटर्स', query: 'High-Pressure Axial Piston Pump' },
        { id: 'gears', title: 'गियर व ट्रांसमिशन', subtitle: 'हेलिकल गियरबॉक्स, स्पर ड्राइव व शाफ्ट', query: 'CNC Helical Gearbox Assembly' },
        { id: 'sensors', title: 'सेंसर व ऑटोमेशन', subtitle: 'प्रॉक्सिमिटी स्विच, एनकोडर, PLC पुर्जे', query: 'Industrial Inductive Proximity Sensor' },
      ],
    },
    rolesSection: {
      heading: 'औद्योगिक खरीदारों व आपूर्तिकर्ताओं के लिए निर्मित',
      subtitle: 'अलग कार्यक्षेत्र पूछताछ, निजी स्टॉक और कोटेशन को सुरक्षित रखते हैं।',
      buyerTitle: 'औद्योगिक खरीदारों के लिए',
      buyerBadge: 'खरीदार कार्यक्षेत्र',
      buyerFeatures: [
        'पार्ट फोटो अपलोड करें या मॉडल नंबर दर्ज करें',
        'नजदीकी आपूर्तिकर्ताओं के कोटेशन की तुलना करें',
        'AI वॉइस व बहुभाषी चैट सहायता',
        'खरीद ऑर्डर और स्थिति ट्रैक करें',
      ],
      buyerCta: 'खरीदार कंसोल खोलें →',
      supplierTitle: 'सत्यापित आपूर्तिकर्ताओं के लिए',
      supplierBadge: 'आपूर्तिकर्ता कार्यक्षेत्र',
      supplierFeatures: [
        'स्पष्ट व योग्य खरीदार RFQ प्राप्त करें',
        'सहमति-आधारित कॉल से अनावश्यक कॉल घटाएं',
        'स्वचालित निजी कैटलॉग मिलान',
        'खरीदारों से सीधा व सुरक्षित जुड़ाव',
      ],
      supplierCta: 'आपूर्तिकर्ता कंसोल खोलें →',
    },
    radarSection: {
      heading: 'नागपुर औद्योगिक कॉरिडोर रडार',
      subtitle: 'प्रमुख औद्योगिक केंद्रों के बीच वास्तविक हैवरसाइन दूरी गणना (डेमो सिमुलेशन)।',
      istLabel: 'भारतीय मानक समय',
      statusSim: 'डेमो सिमुलेशन • उदाहरणात्मक हब मैप',
      modeLive: 'लॉगिन के बाद लाइव डेटा',
      modeSim: 'सिमुलेट फ्लो',
      radiusLabel: 'खोज दायरा',
      hubsHeading: 'नजदीकी कॉरिडोर हब (डेमो)',
      dataNotice: 'डेमो सिमुलेशन — सक्रिय आपूर्तिकर्ता देखने के लिए खरीदार खाते में लॉगिन करें।',
      verifiedCountLabel: 'सक्रिय आपूर्तिकर्ता रिकॉर्ड',
      avgDispatchLabel: 'अनुमानित ट्रांजिट (डेमो)',
    },
    factorySection: {
      heading: 'आधुनिक विनिर्माण गलियारों के भीतर',
      subtitle: 'वास्तविक उत्पादन तल, रोबोटिक असेंबली लाइन, CNC मशीनें और व्यवस्थित वेयरहाउस।',
    },
    footer: {
      tagline: 'औद्योगिक स्पेयर-पार्ट्स खोज, AI वर्कफ़्लो और क्षेत्रीय आपूर्तिकर्ता नेटवर्क।',
      colPlatform: 'प्लेटफॉर्म',
      colCapabilities: 'क्षमताएं व भाषाएं',
      colContact: 'औद्योगिक केंद्र',
      linkHowItWorks: 'कैसे काम करता है',
      linkBuyerPlatform: 'खरीदार प्लेटफॉर्म',
      linkSupplierPlatform: 'आपूर्तिकर्ता प्लेटफॉर्म',
      cap1: 'AI पार्ट पहचान',
      cap2: 'आपूर्तिकर्ता मिलान',
      cap3: 'वॉइस व चैट AI',
      cap4: 'अंग्रेज़ी, मराठी, तेलुगू व हिन्दी',
      hubCity: 'नागपुर औद्योगिक क्षेत्र, महाराष्ट्र, भारत',
      hubNote: 'सत्यापित संपर्क के लिए कृपया अपने खाते में लॉग इन करें।',
      copyright: '© PARTBRIDGE AI. औद्योगिक स्पेयर-पार्ट्स खरीद प्लेटफॉर्म।',
    },
    buyerDashboard: {
      title: 'खरीदार अवलोकन',
      overviewHeading: 'खरीद अवलोकन',
      kpiEnquiries: 'कुल पूछताछ',
      kpiEnquiriesHelper: 'आपकी दर्ज आवश्यकताएं',
      kpiSuppliers: 'संपर्क किए गए आपूर्तिकर्ता',
      kpiSuppliersHelper: 'RFQ रिकॉर्ड वाले आपूर्तिकर्ता',
      kpiQuotations: 'जारी कोटेशन',
      kpiQuotationsHelper: 'आपूर्तिकर्ता-पुष्ट प्रस्ताव',
      kpiOrders: 'ऑर्डर',
      kpiOrdersHelper: 'खरीद ऑर्डर अनुरोध',
      agentHeading: 'खरीदार AI एजेंट से पूछें',
      agentDesc: 'पार्ट नंबर या मशीन मॉडल दर्ज करें, अपनी आवश्यकता लिखें और चाहें तो फोटो संलग्न करें।',
      agentPlaceholder: 'मॉडल नंबर या पार्ट की आवश्यकता दर्ज करें...',
      attachPhoto: 'फोटो संलग्न करें',
      askAiButton: 'AI एजेंट से पूछें',
    },
    locationBar: {
      locationLabel: 'स्थान:',
      notSelected: 'चयनित नहीं',
      useCurrentLocation: 'वर्तमान स्थान उपयोग करें',
      detecting: 'खोजा जा रहा है...',
      setCoordinates: 'निर्देशांक सेट करें',
      hideCoordinates: 'निर्देशांक छुपाएं',
      deliveryAddress: 'डिलीवरी पता',
      hideAddress: 'पता छुपाएं',
      clear: 'हटाएं',
      privacyInfoAria: 'स्थान गोपनीयता जानकारी',
    },
  },
  'ta-IN': {} as SiteUiStrings,
  'kn-IN': {} as SiteUiStrings,
  'gu-IN': {} as SiteUiStrings,
  'bn-IN': {} as SiteUiStrings,
  'pa-IN': {} as SiteUiStrings,
};

function withEnglishFallback(overrides: Partial<{
  nav: Partial<SiteUiStrings['nav']>;
  hero: Partial<SiteUiStrings['hero']>;
  buyerDashboard: Partial<SiteUiStrings['buyerDashboard']>;
  locationBar: Partial<SiteUiStrings['locationBar']>;
}>): SiteUiStrings {
  const en = SITE_UI_STRINGS['en-IN'];
  return {
    ...en,
    nav: { ...en.nav, ...overrides.nav },
    hero: { ...en.hero, ...overrides.hero },
    buyerDashboard: { ...en.buyerDashboard, ...overrides.buyerDashboard },
    locationBar: { ...en.locationBar, ...overrides.locationBar },
  };
}

SITE_UI_STRINGS['ta-IN'] = withEnglishFallback({
  nav: { howItWorks: 'எப்படி செயல்படுகிறது', parts3d: '3D பாகங்கள்', categories: 'வகைகள்', liveNetwork: 'நேரலை நெட்வொர்க்', buyerSupplier: 'வாங்குபவர் & சப்ளையர்', logIn: 'உள்நுழைக', getStarted: 'தொடங்குக', openConsole: 'கன்சோல் திற' },
  hero: { line1: 'தொழில்துறை உதிரி பாகங்கள்.', line2: 'ஜீரோ டவுன்டைம்.', ctaPrimary: 'தேடலைத் தொடங்கு →', ctaSecondary: '3D பாகங்கள்' },
  buyerDashboard: { title: 'வாங்குபவர் டாஷ்போர்டு', overviewHeading: 'கொள்முதல் கண்ணோட்டம்', askAiButton: 'AI ஏஜென்ட் கேள்' },
  locationBar: { useCurrentLocation: 'எனது இடத்தைப் பயன்படுத்து', clear: 'நீக்கு' },
});

SITE_UI_STRINGS['kn-IN'] = withEnglishFallback({
  nav: { howItWorks: 'ಇದು ಹೇಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ', parts3d: '3D ಭಾಗಗಳು', categories: 'ವರ್ಗಗಳು', liveNetwork: 'ಲೈವ್ ನೆಟ್‌ವರ್ಕ್', buyerSupplier: 'ಖರೀದಿದಾರ & ಪೂರೈಕೆದಾರ', logIn: 'ಲಾಗಿನ್', getStarted: 'ಪ್ರಾರಂಭಿಸಿ', openConsole: 'ಕನ್ಸೋಲ್ ತೆರೆಯಿರಿ' },
  hero: { line1: 'ಕೈಗಾರಿಕಾ ಬಿಡಿ ಭಾಗಗಳು.', line2: 'ಜೀರೋ ಡೌನ್‌ಟೈಮ್.', ctaPrimary: 'ಸೋರ್ಸಿಂಗ್ ಪ್ರಾರಂಭಿಸಿ →', ctaSecondary: '3D ಭಾಗಗಳು' },
  buyerDashboard: { title: 'ಖರೀದಿದಾರ ಡ್ಯಾಶ್‌ಬೋರ್ಡ್', overviewHeading: 'ಖರೀದಿ ಅವಲೋಕನ', askAiButton: 'AI ಏಜೆಂಟ್ ಕೇಳಿ' },
  locationBar: { useCurrentLocation: 'ನನ್ನ ಸ್ಥಳವನ್ನು ಬಳಸಿ', clear: 'ತೆರವುಗೊಳಿಸಿ' },
});

SITE_UI_STRINGS['gu-IN'] = withEnglishFallback({
  nav: { howItWorks: 'આ કેવી રીતે કામ કરે છે', parts3d: '3D પાર્ટ્સ', categories: 'શ્રેણીઓ', liveNetwork: 'લાઇવ નેટવર્ક', buyerSupplier: 'ખરીદદાર & સપ્લાયર', logIn: 'લોગ ઇન', getStarted: 'શરૂ કરો', openConsole: 'કન્સોલ ખોલો' },
  hero: { line1: 'ઔદ્યોગિક સ્પેર પાર્ટ્સ.', line2: 'ઝીરો ડાઉનટાઇમ.', ctaPrimary: 'સોર્સિંગ શરૂ કરો →', ctaSecondary: '3D પાર્ટ્સ' },
  buyerDashboard: { title: 'ખરીદદાર ડેશબોર્ડ', overviewHeading: 'ખરીદી સારાંશ', askAiButton: 'AI એજન્ટ પૂછો' },
  locationBar: { useCurrentLocation: 'મારું સ્થાન વાપરો', clear: 'સાફ કરો' },
});

SITE_UI_STRINGS['bn-IN'] = withEnglishFallback({
  nav: { howItWorks: 'কীভাবে কাজ করে', parts3d: '3D পার্টস', categories: 'বিভাগসমূহ', liveNetwork: 'লাইভ নেটওয়ার্ক', buyerSupplier: 'ক্রেতা ও সরবরাহকারী', logIn: 'লগ ইন', getStarted: 'শুরু করুন', openConsole: 'কনসোল খুলুন' },
  hero: { line1: 'শিল্প স্পেয়ার পার্টস।', line2: 'জিরো ডাউনটাইম।', ctaPrimary: 'সোর্সিং শুরু করুন →', ctaSecondary: '3D পার্টস' },
  buyerDashboard: { title: 'ক্রেতা ড্যাশবোর্ড', overviewHeading: 'ক্রয় ওভারভিউ', askAiButton: 'AI এজেন্ট জিজ্ঞাসা করুন' },
  locationBar: { useCurrentLocation: 'আমার অবস্থান ব্যবহার করুন', clear: 'মুছুন' },
});

SITE_UI_STRINGS['pa-IN'] = withEnglishFallback({
  nav: { howItWorks: 'ਇਹ ਕਿਵੇਂ ਕੰਮ ਕਰਦਾ ਹੈ', parts3d: '3D ਪਾਰਟਸ', categories: 'ਸ਼੍ਰੇਣੀਆਂ', liveNetwork: 'ਲਾਈਵ ਨੈੱਟਵਰਕ', buyerSupplier: 'ਖਰੀਦਦਾਰ ਅਤੇ ਸਪਲਾਇਰ', logIn: 'ਲੌਗ ਇਨ', getStarted: 'ਸ਼ੁਰੂ ਕਰੋ', openConsole: 'ਕੰਸੋਲ ਖੋਲ੍ਹੋ' },
  hero: { line1: 'ਉਦਯੋਗਿਕ ਸਪੇਅਰ ਪਾਰਟਸ।', line2: 'ਜ਼ੀਰੋ ਡਾਊਨਟਾਈਮ।', ctaPrimary: 'ਸੋਰਸਿੰਗ ਸ਼ੁਰੂ ਕਰੋ →', ctaSecondary: '3D ਪਾਰਟਸ' },
  buyerDashboard: { title: 'ਖਰੀਦਦਾਰ ਡੈਸ਼ਬੋਰਡ', overviewHeading: 'ਖਰੀਦ ਸੰਖੇਪ', askAiButton: 'AI ਏਜੰਟ ਪੁੱਛੋ' },
  locationBar: { useCurrentLocation: 'ਮੇਰਾ ਟਿਕਾਣਾ ਵਰਤੋ', clear: 'ਸਾਫ਼ ਕਰੋ' },
});
