import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type Language = 'en' | 'mr';

const STORAGE_KEY = 'utsavmandala-lang';

const TRANSLATIONS = {
  en: {
    // Brand & Shell
    appName: 'Mangalmurti Mandal',
    appSubtitle: 'Prakashnagar, Sangli',
    signIn: 'Sign In',
    setupAdmin: 'Setup Admin',
    setupSuperAdmin: 'Setup Super Admin',
    committeeSignIn: 'Committee Sign In',
    signOut: 'Sign Out',
    signedOutToast: 'Signed out securely',
    lightMode: 'Light mode',
    darkMode: 'Dark mode',
    retry: 'Retry',
    cancel: 'Cancel',
    save: 'Save',
    saving: 'Saving...',
    deleteRecord: 'Delete Record',
    deleting: 'Deleting...',
    previous: 'Previous',
    next: 'Next',
    all: 'All',
    actions: 'Actions',
    status: 'Status',
    date: 'Date',
    notes: 'Notes',
    description: 'Description',
    showingRecords: 'Showing',
    ofRecords: 'of',
    recordsLabel: 'records',

    // Read-only preview banner
    readOnlyTitle: 'Read-Only Preview',
    readOnlyDescBootstrap:
      'member phone numbers and donor contact info are protected. Claim the initial Super Admin account to enable full editing and approvals.',
    readOnlyDescLogin:
      'member phone numbers and donor contact info are protected. Sign in with your committee role to add or modify records.',
    claimSuperAdminArrow: 'Claim Super Admin →',
    signInArrow: 'Sign In →',

    // Navigation Groups & Items
    groupOverview: 'Overview',
    groupPeopleFinance: 'People & Finance',
    groupFestivalOps: 'Festival Operations',
    groupArchiveGov: 'Archive & Governance',
    navDashboard: 'Dashboard',
    navMembers: 'Members',
    navDonations: 'Donations',
    navExpenses: 'Expenses',
    navYearly: 'Year-Wise History',
    navEvents: 'Festival & Events',
    navInventory: 'Inventory & Assets',
    navTasks: 'Committee Tasks',
    navVisitors: 'Devotees & Volunteers',
    navGallery: 'Gallery & Docs',
    navReports: 'Reports & Analytics',
    navAdmin: 'Admin & Security',

    // Auth Modal
    authClaimTitle: 'Claim Super Admin Account',
    authClaimSub:
      'First-run setup: create the primary Super Admin account to manage finances, roles, and records.',
    authLoginSub:
      'Sign in with your assigned Mandal role to record donations, approve expenses, or edit records.',
    authClaimInfo:
      'This one-time setup locks automatically once claimed. You can then create Treasurer, Secretary, Committee Member, and Viewer accounts under Admin & Security.',
    authLoginInfo:
      'Protected by server-side scrypt password hashing and role-based access control.',
    adminFullName: 'Administrator Full Name *',
    committeeDesignation: 'Committee Designation *',
    emailAddress: 'Email Address *',
    choosePassword: 'Choose Password (min 8 characters) *',
    passwordLabel: 'Password *',
    settingUp: 'Setting up...',
    signingIn: 'Signing in...',
    claimSuperAdminBtn: 'Claim Super Admin',
    resetPassword: 'Reset Password',
    resetPasswordOtp: 'Reset Password (OTP)',
    forgotPasswordPrompt: 'Forgot your password?',
    authResetTitle: 'Reset Password via Mobile OTP',
    authResetSub:
      'Receive a 6-digit OTP on your registered mobile number to set a new password.',
    authResetInfo:
      'Enter your registered 10-digit mobile number. A one-time 6-digit OTP will be sent via SMS (valid for 10 minutes).',
    mobileNumberLabel: 'Registered Mobile Number *',
    optionalMobileLabel: 'Mobile Number (for OTP password reset)',
    optionalEmailLabel: 'Account Email (optional)',
    sendOtpBtn: 'Send OTP to Mobile',
    sendingOtp: 'Sending OTP...',
    resendOtpBtn: 'Resend OTP',
    otpCodeLabel: '6-Digit OTP Code *',
    newPasswordLabel: 'New Password (min 8 characters) *',
    confirmNewPasswordLabel: 'Confirm New Password *',
    verifyAndResetBtn: 'Verify OTP & Reset Password',
    resettingPassword: 'Resetting password...',
    backToSignIn: 'Back to Sign In',

    // Dashboard
    heroDesc:
      'Centralized Ganpati Mandal portal for committee members, devotee donations, transparent expenses, official archive, and financial reports.',
    quickRecordDonation: 'Record Donation',
    quickAddExpense: 'Add Expense',
    quickAddMember: 'Add Member',
    quickScheduleEvent: 'Schedule Event',
    countdownLabel: 'Countdown',
    festivalUnderway: 'Ganpati Bappa Morya — Festival Underway',
    days: 'Days',
    hours: 'Hours',
    mins: 'Mins',
    secs: 'Secs',
    kpiMembers: 'Total Mandal Members',
    kpiActiveHonorary: 'active & honorary',
    kpiVolunteers: 'volunteers',
    kpiDonations: 'Total Donations Collected',
    kpiPendingClearance: 'pending clearance',
    kpiReceipts: 'receipts',
    kpiExpenses: 'Total Festival Expenses',
    kpiPendingApproval: 'pending approval',
    kpiBalance: 'Available Mandal Balance',
    kpiAnnualBudgetUsed: 'Annual Budget Utilized',
    chartDonationsVsExpenses: 'Donations vs Approved Expenses',
    chartCashflowSub: 'Monthly cashflow comparison across recent Mandal periods',
    fullReports: 'Full Reports',
    chartExpenseBreakdown: 'Expense Breakdown',
    chartExpenseBreakdownSub: 'Share of approved festival spend',
    recentTransactions: 'Recent Transactions',
    ledger: 'Ledger',
    upcomingPrograms: 'Upcoming Programs & Aarti',
    schedule: 'Schedule',
    pendingTasksTitle: 'Pending Committee Tasks',
    allTasks: 'All Tasks',
    doneBtn: 'Done',
    dueLabel: 'Due',
    noUpcomingEvents: 'No upcoming events scheduled yet.',
    allTasksCompleted: 'All committee tasks are completed.',
    pendingApprovalsTitle: 'Pending Approvals & Clearances',
    noPendingApprovals: 'All donations and expenses are cleared.',
    committeeMembersTitle: 'Mandal Committee Members',
    allMembers: 'All Members',

    // Members
    membersTitle: 'Mandal Members Directory',
    membersRegistered: 'registered members',
    membersActiveSub: 'active committee & volunteers',
    addMemberBtn: 'Add Member',
    searchMembersPlaceholder: 'Search name, ID, role, phone...',
    sortRecent: 'Sort: Recently Added',
    sortName: 'Sort: Name (A–Z)',
    sortJoining: 'Sort: Joining Date',
    colMember: 'Member',
    colId: 'ID',
    colRoleDesig: 'Role & Designation',
    colContact: 'Contact',
    colJoined: 'Joined',
    noMembersTitle: 'No matching members found',
    noMembersDesc: 'Try adjusting your search query or add a new Mandal member to the directory.',
    addFirstMember: 'Add First Member',
    addNewMemberModal: 'Add New Mandal Member',
    editMemberModal: 'Edit Member',
    memberModalSub: 'Record committee designation, contact information, and membership status.',
    linkedDonations: 'Linked Donations',
    assignedTasks: 'Assigned Tasks',
    removeMemberTitle: 'Remove Mandal Member',

    // Donations
    donationsTitle: 'Donations & Receipts',
    donationsSub:
      'Track devotee contributions, sponsor pledges, and generate printable official receipts',
    recordDonationBtn: 'Record Donation',
    totalCollectionCompleted: 'Total Collection (Completed)',
    pendingClearanceLabel: 'Pending Clearance',
    todaysCollection: "Today's Collection",
    latestDayLabel: 'Latest Day',
    donorsAndReceipts: 'Donors & Receipts',
    donationRegisterTab: 'Donation Register',
    donorWiseTab: 'Donor-wise Report',
    searchDonationsPlaceholder: 'Search donor, receipt, seva...',
    allStatuses: 'All Statuses',
    allMethods: 'All Methods',
    colReceiptDate: 'Receipt & Date',
    colDonor: 'Donor',
    colCategoryPurpose: 'Category & Purpose',
    colMethod: 'Method',
    colAmount: 'Amount',
    officialReceiptTitle: 'Official Donation Receipt',
    shreeGaneshaya: '|| SHREE GANESHAYA NAMAH ||',
    receivedFrom: 'Received From',
    categorySeva: 'Category / Seva',
    paymentMode: 'Payment Mode',
    amountReceived: 'Amount Received',
    recordedByLabel: 'Recorded by',
    authorizedTreasurer: 'Authorized Treasurer',
    printReceipt: 'Print Receipt',
    downloadPdf: 'Download PDF',
    issueReceiptBtn: 'Issue Receipt',
    saveDonationBtn: 'Save Donation',

    // Expenses
    expensesTitle: 'Expenses & Budget Approval',
    expensesSub:
      'Track vendor payouts, attach bills, and approve festival expenditures transparently',
    addExpenseBtn: 'Add Expense',
    totalCollectedIncome: 'Total Collected Income',
    approvedExpensesLabel: 'Approved Expenses',
    awaitingApprovalLabel: 'Awaiting Approval',
    remainingBalanceLabel: 'Remaining Balance',
    searchExpensesPlaceholder: 'Search title, vendor...',
    allCategories: 'All Categories',
    colExpenseCategory: 'Expense & Category',
    colVendor: 'Vendor',
    colDateMode: 'Date & Mode',
    colApprovalStatus: 'Approval Status',
    approveBtn: 'Approve',
    rejectBtn: 'Reject',
    submitExpenseBtn: 'Submit Expense',
    approveImmediately: 'Approve immediately',
    rejectExpenseTitle: 'Reject Expense Request',
    confirmReject: 'Confirm Reject',

    // Events
    eventsTitle: 'Festival Programs & Aarti Schedule',
    eventsSub:
      'Plan daily Aarti timings, cultural evenings, competitions, budgets, and attendance',
    createEventBtn: 'Create Event',
    nextUpcomingProgram: 'Next Upcoming Program',
    allEventsTab: 'All Events',
    aartiScheduleTab: 'Aarti Schedule',
    eventCalendarTab: 'Event Calendar',
    allProgramTypes: 'All Program Types',
    budgetLabel: 'Budget',
    spentLabel: 'Spent',
    expectedLabel: 'expected',
    attendedLabel: 'attended',
    coordinatorLabel: 'Coordinator',

    // Inventory
    inventoryTitle: 'Inventory & Asset Management',
    inventorySub:
      'Track Mandal-owned equipment, rented sound/lighting, borrowed items, and stock alerts',
    addAssetBtn: 'Add Equipment / Asset',
    stockAttentionTitle: 'Stock & Maintenance Attention Required',
    lowStockPrefix: 'Low stock:',
    needsServicePrefix: 'Needs service:',
    ownedAssetValuation: 'Owned Asset Valuation',
    lowStockAlertsLabel: 'Low-Stock Alerts',
    rentedBorrowedLabel: 'Rented & Borrowed',
    allAssetsTab: 'All Assets',
    ownedTab: 'Owned',
    rentedTab: 'Rented',
    borrowedTab: 'Borrowed',
    colEquipmentLocation: 'Equipment & Location',
    colOwnership: 'Ownership',
    colQuantity: 'Quantity',
    colCost: 'Cost',
    colCondition: 'Condition',
    adjustStockTitle: 'Adjust Stock Quantity',
    applyAdjustment: 'Apply Adjustment',
    stockHistoryTitle: 'Stock History',

    // Tasks
    tasksTitle: 'Committee Tasks & Responsibilities',
    tasksSub:
      'Assign multi-member festival duties, track deadlines, and log committee progress updates',
    newTaskBtn: 'New Task',
    searchTasksPlaceholder: 'Search tasks...',
    allPriorities: 'All Priorities',
    updatesBtn: 'Updates',
    startBtn: 'Start',
    completeBtn: 'Complete',
    unassigned: 'Unassigned',
    postProgressUpdate: 'Post Progress Update',
    postBtn: 'Post',

    // Visitors & Volunteers
    visitorsTitle: 'Devotees, VIP Visits & Volunteers',
    visitorsSub:
      'Track daily darshan footfall, VIP guest arrangements, and Swayamsevak duty rosters',
    registerVolunteerBtn: 'Register Volunteer',
    logFootfallBtn: 'Log Daily Footfall',
    totalDevoteesLogged: 'Total Devotees Logged',
    prasadServings: 'Prasad Servings',
    specialVipVisits: 'Special / VIP Visits',
    registeredVolunteers: 'Registered Volunteers',
    footfallVipTab: 'Daily Footfall & VIP Visits',
    volunteersDutiesTab: 'Volunteers & Duties',
    footfallChartTitle: 'Daily Darshan Footfall & Prasad Distribution',
    colDevotees: 'Devotees',
    colPrasad: 'Prasad',
    colVipGuest: 'VIP / Special Guest',
    colArrangements: 'Arrangements & Escort',
    colVolunteer: 'Volunteer',
    colShift: 'Shift & Availability',
    colAssignedDuty: 'Assigned Duty',

    // Gallery & Docs
    galleryTitle: 'Festival Gallery & Official Archive',
    gallerySub:
      'Preserve yearly Ganeshotsav memories alongside municipal NOCs, permits, and audited files',
    addDocumentBtn: 'Add Document',
    uploadMediaBtn: 'Upload Photo / Video',
    photoGalleryTab: 'Photo & Video Gallery',
    permissionsRecordsTab: 'Permissions & Records',
    allYears: 'All Years',
    searchArchivePlaceholder: 'Search archive...',
    colDocRef: 'Document & Reference No',
    colCategoryYear: 'Category & Year',
    colAuthority: 'Issuing Authority',
    colIssuedValid: 'Issued / Valid Till',

    // Reports
    reportsTitle: 'Reports & Financial Analytics',
    reportsSub:
      'Filter financial, member, and event ledgers and export directly to Excel, CSV, or PDF',
    exportCsv: 'Export CSV',
    exportExcel: 'Export Excel',
    exportPdf: 'Export PDF',
    fromDate: 'From Date',
    toDate: 'To Date',
    categoryFilter: 'Category Filter',
    memberFilter: 'Member Filter',
    allMembersOption: 'All Members',
    tabFinancial: 'Financial Statement',
    tabDonationReport: 'Donation Report',
    tabExpenseReport: 'Expense Report',
    tabMemberReport: 'Member Report',
    tabEventReport: 'Event Report',
    chartMonthlyTrend: 'Monthly Income & Expense Trend',
    chartEventBudget: 'Event Budget vs Actual Spend',
    chartPaymentMethods: 'Donations by Payment Method',

    // Admin & Security
    adminTitle: 'Admin Panel, Roles & Security',
    signedInAs: 'Signed in as',
    adminPreviewSub:
      'Currently in Read-Only Preview — sign in to manage committee roles and settings',
    downloadBackup: 'Download Backup',
    tabRbac: 'Role Permissions',
    tabUsers: 'User Accounts',
    tabSettings: 'Mandal Settings',
    tabAudit: 'Audit Log',
    rbacMatrixTitle: 'Role-Based Access Control (RBAC) Matrix',
    rbacMatrixSub: 'All permissions are verified on the server for every API request',
    authorizedAccountsTitle: 'Authorized Committee Accounts',
    createAccountBtn: 'Create Account',
    mandalProfileTitle: 'Mandal Profile & Festival Configuration',
    saveSettingsBtn: 'Save Mandal Settings',
    auditTrailTitle: 'Security & Financial Audit Trail',
    auditTrailSub:
      'Immutable chronological record of financial changes, approvals, and user actions',

    // Interactive Shell, Notifications & Year Switcher
    collapseSidebar: 'Collapse sidebar',
    expandSidebar: 'Expand sidebar',
    notificationsTitle: 'Mandal Alerts & Updates',
    noNotifications: 'All caught up! No pending alerts right now.',
    mobileMenuLabel: 'Menu',
    festivalYearLabel: 'Festival Year',
    allYearsFilter: 'All Years',
    nextReceiptPreview: 'Next Receipt Preview',
    projectedCollection: 'Projected Total Collection',
    projectedBalance: 'Projected Balance After Expense',
    balanceWarningNegative: 'This expense exceeds the currently available balance.',
    dragDropBillHint: 'Drag & drop bill image or PDF here, or click to browse',
    removeAttachment: 'Remove file',

    // Bappa's Assistant Chatbot
    askBappaLabel: 'Ask Bappa 🧡',
    bappaTitle: "Bappa's Assistant",
    bappaSubtitle: 'AI Mandal Helper & Bill Scanner',
    bappaWelcome:
      'Ganpati Bappa Morya! Ask me about Mandal balance, donations, pending approvals, or committee members — or drop a receipt/bill photo or PDF here to extract and save it automatically.',
    bappaPlaceholder: 'Ask about balance, donations, members, or drop a bill...',
    bappaMinimize: 'Minimize',
    bappaClose: 'Close assistant',
    bappaUploadTooltip: 'Upload bill, receipt, or NOC (PNG, JPG, WebP, PDF)',
    bappaDropPrompt: 'Drop receipt, vendor bill, or NOC here',
    bappaUploadingStatus: 'Uploading document...',
    bappaAnalyzingStatus: 'Extracting details with Gemini AI...',
    bappaExtractedTitle: 'Extracted Record — Review Before Saving',
    bappaConfirmSave: 'Confirm & Save',
    bappaEditFields: 'Edit',
    bappaDoneEditing: 'Done Editing',
    bappaRecordSaved: 'Saved to Mandal database and refreshed!',
    bappaSignInToSave: 'Please sign in with your committee account to save extracted records.',
    bappaQuickPrompt1: 'Show current balance & pending expenses',
    bappaQuickPrompt2: 'Summarize recent donations & top categories',
    bappaQuickPrompt3: 'How many active committee members do we have?',
  },
  mr: {
    // Brand & Shell
    appName: 'मंगलमूर्ती गणेशोत्सव मंडळ',
    appSubtitle: 'प्रकाशनगर, सांगली',
    signIn: 'साइन इन',
    setupAdmin: 'प्रशासक सेटअप',
    setupSuperAdmin: 'मुख्य प्रशासक सेटअप',
    committeeSignIn: 'समिती साइन इन',
    signOut: 'साइन आउट',
    signedOutToast: 'सुरक्षितपणे साइन आउट झाले',
    lightMode: 'लाईट मोड',
    darkMode: 'डार्क मोड',
    retry: 'पुन्हा प्रयत्न करा',
    cancel: 'रद्द करा',
    save: 'जतन करा',
    saving: 'जतन होत आहे...',
    deleteRecord: 'नोंद हटवा',
    deleting: 'हटवत आहे...',
    previous: 'मागील',
    next: 'पुढील',
    all: 'सर्व',
    actions: 'कृती',
    status: 'स्थिती',
    date: 'तारीख',
    notes: 'टीपा',
    description: 'तपशील',
    showingRecords: 'दाखवत आहे',
    ofRecords: 'पैकी',
    recordsLabel: 'नोंदी',

    // Read-only preview banner
    readOnlyTitle: 'केवळ पाहण्यासाठी (प्रीव्ह्यू)',
    readOnlyDescBootstrap:
      'सभासद व देणगीदारांचे संपर्क क्रमांक सुरक्षित ठेवले आहेत. नोंदी बदलण्यासाठी व मंजुरीसाठी प्रथम मुख्य प्रशासक खाते तयार करा.',
    readOnlyDescLogin:
      'सभासद व देणगीदारांचे संपर्क क्रमांक सुरक्षित ठेवले आहेत. नोंदी जोडण्यासाठी किंवा बदलण्यासाठी समिती खात्याने साइन इन करा.',
    claimSuperAdminArrow: 'मुख्य प्रशासक खाते तयार करा →',
    signInArrow: 'साइन इन करा →',

    // Navigation Groups & Items
    groupOverview: 'आढावा',
    groupPeopleFinance: 'सभासद व अर्थव्यवहार',
    groupFestivalOps: 'उत्सव नियोजन',
    groupArchiveGov: 'संग्रह व प्रशासन',
    navDashboard: 'डॅशबोर्ड',
    navMembers: 'सभासद',
    navDonations: 'देणग्या',
    navExpenses: 'खर्च',
    navYearly: 'वर्षनिहाय हिशोब',
    navEvents: 'उत्सव व कार्यक्रम',
    navInventory: 'साहित्य व मालमत्ता',
    navTasks: 'समिती कार्ये',
    navVisitors: 'भाविक व स्वयंसेवक',
    navGallery: 'गॅलरी व कागदपत्रे',
    navReports: 'अहवाल व विश्लेषण',
    navAdmin: 'प्रशासन व सुरक्षा',

    // Auth Modal
    authClaimTitle: 'मुख्य प्रशासक खाते तयार करा',
    authClaimSub:
      'प्रारंभिक सेटअप: अर्थव्यवहार, भूमिका आणि नोंदी व्यवस्थापित करण्यासाठी मुख्य प्रशासक खाते तयार करा.',
    authLoginSub:
      'देणग्या नोंदवण्यासाठी, खर्च मंजूर करण्यासाठी किंवा नोंदी अद्यतनित करण्यासाठी तुमच्या समिती खात्याने साइन इन करा.',
    authClaimInfo:
      'हे एकदाच करता येणारे सेटअप पूर्ण झाल्यावर सुरक्षितपणे लॉक होते. त्यानंतर तुम्ही प्रशासन व सुरक्षा विभागातून खजिनदार, सचिव, समिती सदस्य व प्रेक्षक खाती तयार करू शकता.',
    authLoginInfo:
      'सर्व्हर-साइड scrypt पासवर्ड एन्क्रिप्शन आणि भूमिका-आधारित प्रवेश नियंत्रणाने सुरक्षित.',
    adminFullName: 'प्रशासकाचे पूर्ण नाव *',
    committeeDesignation: 'समिती पदनाम *',
    emailAddress: 'ईमेल पत्ता *',
    choosePassword: 'पासवर्ड निवडा (किमान ८ अक्षरे) *',
    passwordLabel: 'पासवर्ड *',
    settingUp: 'सेटअप सुरू आहे...',
    signingIn: 'साइन इन होत आहे...',
    claimSuperAdminBtn: 'मुख्य प्रशासक खाते तयार करा',
    resetPassword: 'पासवर्ड बदला',
    resetPasswordOtp: 'पासवर्ड बदला (OTP)',
    forgotPasswordPrompt: 'पासवर्ड विसरलात का?',
    authResetTitle: 'मोबाईल OTP द्वारे पासवर्ड बदला',
    authResetSub:
      'नवीन पासवर्ड सेट करण्यासाठी तुमच्या नोंदणीकृत मोबाईल नंबरवर ६-अंकी OTP मिळवा.',
    authResetInfo:
      'तुमचा नोंदणीकृत १०-अंकी मोबाईल नंबर टाका. SMS द्वारे ६-अंकी OTP पाठवला जाईल (१० मिनिटांसाठी वैध).',
    mobileNumberLabel: 'नोंदणीकृत मोबाईल नंबर *',
    optionalMobileLabel: 'मोबाईल नंबर (OTP पासवर्ड रीसेटसाठी)',
    optionalEmailLabel: 'खात्याचा ईमेल (ऐच्छिक)',
    sendOtpBtn: 'मोबाईलवर OTP पाठवा',
    sendingOtp: 'OTP पाठवत आहे...',
    resendOtpBtn: 'OTP पुन्हा पाठवा',
    otpCodeLabel: '६-अंकी OTP कोड *',
    newPasswordLabel: 'नवीन पासवर्ड (किमान ८ अक्षरे) *',
    confirmNewPasswordLabel: 'नवीन पासवर्डची पुष्टी करा *',
    verifyAndResetBtn: 'OTP तपासा व पासवर्ड बदला',
    resettingPassword: 'पासवर्ड बदलत आहे...',
    backToSignIn: 'साइन इन वर परत जा',

    // Dashboard
    heroDesc:
      'गणपती मंडळाचे सभासद, भाविकांच्या देणग्या, पारदर्शक खर्च, अधिकृत दस्तऐवज आणि आर्थिक अहवालांचे एकत्रित डिजिटल व्यवस्थापन.',
    quickRecordDonation: 'देणगी नोंदवा',
    quickAddExpense: 'खर्च जोडा',
    quickAddMember: 'सभासद जोडा',
    quickScheduleEvent: 'कार्यक्रम जोडा',
    countdownLabel: 'उलटगणती',
    festivalUnderway: 'गणपती बाप्पा मोरया — गणेशोत्सव सुरू आहे',
    days: 'दिवस',
    hours: 'तास',
    mins: 'मिनिटे',
    secs: 'सेकंद',
    kpiMembers: 'एकूण मंडळ सभासद',
    kpiActiveHonorary: 'सक्रिय व मानद',
    kpiVolunteers: 'स्वयंसेवक',
    kpiDonations: 'एकूण जमा देणग्या',
    kpiPendingClearance: 'प्रलंबित रक्कम',
    kpiReceipts: 'पावत्या',
    kpiExpenses: 'एकूण मंजूर खर्च',
    kpiPendingApproval: 'मंजुरीसाठी प्रलंबित',
    kpiBalance: 'उपलब्ध शिल्लक रक्कम',
    kpiAnnualBudgetUsed: 'वार्षिक अंदाजपत्रक वापर',
    chartDonationsVsExpenses: 'देणग्या विरुद्ध मंजूर खर्च',
    chartCashflowSub: 'मासिक जमा-खर्च तुलनात्मक आलेख',
    fullReports: 'संपूर्ण अहवाल',
    chartExpenseBreakdown: 'खर्चाचे वर्गीकरण',
    chartExpenseBreakdownSub: 'मंजूर उत्सव खर्चाचा विभागनिहाय हिस्सा',
    recentTransactions: 'अलीकडील आर्थिक व्यवहार',
    ledger: 'नोंदवही',
    upcomingPrograms: 'आगामी कार्यक्रम व आरती',
    schedule: 'वेळापत्रक',
    pendingTasksTitle: 'प्रलंबित समिती कार्ये',
    allTasks: 'सर्व कार्ये',
    doneBtn: 'पूर्ण',
    dueLabel: 'अंतिम तारीख',
    noUpcomingEvents: 'सध्या कोणतेही आगामी कार्यक्रम नोंदवलेले नाहीत.',
    allTasksCompleted: 'सर्व समिती कार्ये पूर्ण झाली आहेत.',
    pendingApprovalsTitle: 'प्रलंबित मंजुरी व देणग्या',
    noPendingApprovals: 'सर्व देणग्या आणि खर्च अद्ययावत व मंजूर आहेत.',
    committeeMembersTitle: 'मंडळ समिती सभासद',
    allMembers: 'सर्व सभासद',

    // Members
    membersTitle: 'मंडळ सभासद यादी',
    membersRegistered: 'नोंदणीकृत सभासद',
    membersActiveSub: 'सक्रिय समिती व स्वयंसेवक',
    addMemberBtn: 'सभासद जोडा',
    searchMembersPlaceholder: 'नाव, क्रमांक, पद, फोन शोधा...',
    sortRecent: 'क्रम: नवीनतम नोंदी',
    sortName: 'क्रम: नाव (अ–ज्ञ)',
    sortJoining: 'क्रम: सहभाग तारीख',
    colMember: 'सभासद',
    colId: 'सभासद क्र.',
    colRoleDesig: 'भूमिका व पदनाम',
    colContact: 'संपर्क',
    colJoined: 'सहभाग दिनांक',
    noMembersTitle: 'कोणतेही सभासद आढळले नाहीत',
    noMembersDesc: 'शोध फिल्टर बदला किंवा नवीन मंडळ सभासद जोडा.',
    addFirstMember: 'पहिला सभासद जोडा',
    addNewMemberModal: 'नवीन मंडळ सभासद जोडा',
    editMemberModal: 'सभासद माहिती बदला',
    memberModalSub: 'समिती पदनाम, संपर्क तपशील आणि सदस्यत्व स्थिती नोंदवा.',
    linkedDonations: 'संलग्न देणग्या',
    assignedTasks: 'सोपवलेली कार्ये',
    removeMemberTitle: 'सभासद काढून टाका',

    // Donations
    donationsTitle: 'देणग्या व पावत्या',
    donationsSub:
      'भाविक व प्रायोजकांच्या देणग्या नोंदवा आणि छापण्यायोग्य अधिकृत पावत्या तयार करा',
    recordDonationBtn: 'देणगी नोंदवा',
    totalCollectionCompleted: 'एकूण जमा देणगी (पूर्ण)',
    pendingClearanceLabel: 'प्रलंबित रक्कम',
    todaysCollection: 'आजची जमा देणगी',
    latestDayLabel: 'अलीकडील दिवस',
    donorsAndReceipts: 'देणगीदार व पावत्या',
    donationRegisterTab: 'देणगी नोंदवही',
    donorWiseTab: 'देणगीदारनिहाय अहवाल',
    searchDonationsPlaceholder: 'देणगीदार, पावती क्र., सेवा शोधा...',
    allStatuses: 'सर्व स्थिती',
    allMethods: 'सर्व माध्यमे',
    colReceiptDate: 'पावती व तारीख',
    colDonor: 'देणगीदार',
    colCategoryPurpose: 'प्रकार व उद्देश',
    colMethod: 'माध्यम',
    colAmount: 'रक्कम',
    officialReceiptTitle: 'अधिकृत देणगी पावती',
    shreeGaneshaya: '|| श्री गणेशाय नमः ||',
    receivedFrom: 'देणगीदाराचे नाव',
    categorySeva: 'देणगी प्रकार / सेवा',
    paymentMode: 'देयक माध्यम',
    amountReceived: 'प्राप्त रक्कम',
    recordedByLabel: 'नोंदकर्ता',
    authorizedTreasurer: 'अधिकृत खजिनदार',
    printReceipt: 'पावती प्रिंट करा',
    downloadPdf: 'PDF डाउनलोड करा',
    issueReceiptBtn: 'पावती तयार करा',
    saveDonationBtn: 'देणगी जतन करा',

    // Expenses
    expensesTitle: 'खर्च व अंदाजपत्रक मंजुरी',
    expensesSub:
      'विक्रेत्यांचे देयक, बिले आणि उत्सव खर्चाची पारदर्शक मंजुरी व्यवस्थापित करा',
    addExpenseBtn: 'खर्च जोडा',
    totalCollectedIncome: 'एकूण जमा उत्पन्न',
    approvedExpensesLabel: 'मंजूर खर्च',
    awaitingApprovalLabel: 'मंजुरी प्रतीक्षेत',
    remainingBalanceLabel: 'शिल्लक निधी',
    searchExpensesPlaceholder: 'खर्चाचे शीर्षक, विक्रेता शोधा...',
    allCategories: 'सर्व विभाग',
    colExpenseCategory: 'खर्च व विभाग',
    colVendor: 'विक्रेता / लाभार्थी',
    colDateMode: 'तारीख व माध्यम',
    colApprovalStatus: 'मंजुरी स्थिती',
    approveBtn: 'मंजूर',
    rejectBtn: 'नाकारा',
    submitExpenseBtn: 'खर्च सादर करा',
    approveImmediately: 'तात्काळ मंजूर करा',
    rejectExpenseTitle: 'खर्च विनंती नाकारा',
    confirmReject: 'नाकारण्याची खात्री करा',

    // Events
    eventsTitle: 'उत्सव कार्यक्रम व आरती वेळापत्रक',
    eventsSub:
      'दैनंदिन आरती वेळा, सांस्कृतिक कार्यक्रम, स्पर्धा, अंदाजपत्रक आणि उपस्थितीचे नियोजन करा',
    createEventBtn: 'कार्यक्रम तयार करा',
    nextUpcomingProgram: 'पुढील आगामी कार्यक्रम',
    allEventsTab: 'सर्व कार्यक्रम',
    aartiScheduleTab: 'आरती वेळापत्रक',
    eventCalendarTab: 'कार्यक्रम दिनदर्शिका',
    allProgramTypes: 'सर्व कार्यक्रम प्रकार',
    budgetLabel: 'अंदाजपत्रक',
    spentLabel: 'खर्च',
    expectedLabel: 'अपेक्षित',
    attendedLabel: 'उपस्थित',
    coordinatorLabel: 'समन्वयक',

    // Inventory
    inventoryTitle: 'साहित्य व मालमत्ता व्यवस्थापन',
    inventorySub:
      'मंडळाचे साहित्य, भाड्याची ध्वनी-प्रकाश व्यवस्था, उसनवार वस्तू आणि साठा सूचना ट्रॅक करा',
    addAssetBtn: 'साहित्य / मालमत्ता जोडा',
    stockAttentionTitle: 'साठा व देखभाल सूचना',
    lowStockPrefix: 'कमी साठा:',
    needsServicePrefix: 'दुरुस्ती आवश्यक:',
    ownedAssetValuation: 'मालकीच्या मालमत्तेचे मूल्य',
    lowStockAlertsLabel: 'कमी साठा सूचना',
    rentedBorrowedLabel: 'भाड्याचे व उसनवार',
    allAssetsTab: 'सर्व साहित्य',
    ownedTab: 'स्वतःचे',
    rentedTab: 'भाड्याचे',
    borrowedTab: 'उसनवार',
    colEquipmentLocation: 'साहित्य व ठिकाण',
    colOwnership: 'मालकी प्रकार',
    colQuantity: 'प्रमाण',
    colCost: 'किंमत',
    colCondition: 'स्थिती',
    adjustStockTitle: 'साठा प्रमाण समायोजित करा',
    applyAdjustment: 'बदल लागू करा',
    stockHistoryTitle: 'साठा इतिहास',

    // Tasks
    tasksTitle: 'समिती कार्ये व जबाबदाऱ्या',
    tasksSub:
      'समिती सदस्यांना उत्सवाच्या जबाबदाऱ्या सोपवा, अंतिम तारीख पहा आणि प्रगती नोंदी ठेवा',
    newTaskBtn: 'नवीन कार्य',
    searchTasksPlaceholder: 'कार्ये शोधा...',
    allPriorities: 'सर्व प्राधान्यक्रम',
    updatesBtn: 'नोंदी',
    startBtn: 'सुरू करा',
    completeBtn: 'पूर्ण करा',
    unassigned: 'नेमणूक नाही',
    postProgressUpdate: 'प्रगती नोंद जोडा',
    postBtn: 'नोंदवा',

    // Visitors & Volunteers
    visitorsTitle: 'भाविक, व्हीआयपी भेटी व स्वयंसेवक',
    visitorsSub:
      'दैनंदिन दर्शन संख्या, मान्यवरांच्या भेटी व स्वयंसेवकांच्या पाळ्या व्यवस्थापित करा',
    registerVolunteerBtn: 'स्वयंसेवक नोंदणी',
    logFootfallBtn: 'दैनिक भाविक नोंद',
    totalDevoteesLogged: 'एकूण भाविक संख्या',
    prasadServings: 'प्रसाद वाटप',
    specialVipVisits: 'विशेष / व्हीआयपी भेटी',
    registeredVolunteers: 'नोंदणीकृत स्वयंसेवक',
    footfallVipTab: 'भाविक संख्या व व्हीआयपी भेटी',
    volunteersDutiesTab: 'स्वयंसेवक व कर्तव्ये',
    footfallChartTitle: 'दैनिक दर्शन संख्या व प्रसाद वाटप',
    colDevotees: 'भाविक',
    colPrasad: 'प्रसाद',
    colVipGuest: 'व्हीआयपी / विशेष पाहुणे',
    colArrangements: 'व्यवस्था व समन्वयक',
    colVolunteer: 'स्वयंसेवक',
    colShift: 'वेळ व उपलब्धता',
    colAssignedDuty: 'सोपवलेले कर्तव्य',

    // Gallery & Docs
    galleryTitle: 'उत्सव गॅलरी व अधिकृत दस्तऐवज',
    gallerySub:
      'दरवर्षीच्या गणेशोत्सवाच्या आठवणी, महापालिका परवाने, एनओसी आणि लेखापरीक्षण फाइल्स जतन करा',
    addDocumentBtn: 'दस्तऐवज जोडा',
    uploadMediaBtn: 'फोटो / व्हिडिओ अपलोड करा',
    photoGalleryTab: 'फोटो व व्हिडिओ गॅलरी',
    permissionsRecordsTab: 'परवाने व कागदपत्रे',
    allYears: 'सर्व वर्षे',
    searchArchivePlaceholder: 'संग्रह शोधा...',
    colDocRef: 'दस्तऐवज व संदर्भ क्रमांक',
    colCategoryYear: 'प्रकार व वर्ष',
    colAuthority: 'जारी करणारी संस्था',
    colIssuedValid: 'जारी / वैधता दिनांक',

    // Reports
    reportsTitle: 'अहवाल व आर्थिक विश्लेषण',
    reportsSub:
      'तारीख, विभाग व सभासदानुसार अहवाल फिल्टर करा आणि Excel, CSV किंवा PDF मध्ये निर्यात करा',
    exportCsv: 'CSV निर्यात',
    exportExcel: 'Excel निर्यात',
    exportPdf: 'PDF निर्यात',
    fromDate: 'पासून तारीख',
    toDate: 'पर्यंत तारीख',
    categoryFilter: 'विभाग फिल्टर',
    memberFilter: 'सभासद फिल्टर',
    allMembersOption: 'सर्व सभासद',
    tabFinancial: 'आर्थिक विवरणपत्र',
    tabDonationReport: 'देणगी अहवाल',
    tabExpenseReport: 'खर्च अहवाल',
    tabMemberReport: 'सभासद अहवाल',
    tabEventReport: 'कार्यक्रम अहवाल',
    chartMonthlyTrend: 'मासिक उत्पन्न व खर्च कल',
    chartEventBudget: 'कार्यक्रम अंदाजपत्रक विरुद्ध प्रत्यक्ष खर्च',
    chartPaymentMethods: 'माध्यमानुसार देणगी वाटा',

    // Admin & Security
    adminTitle: 'प्रशासन, भूमिका व सुरक्षा',
    signedInAs: 'साइन इन केलेले खाते:',
    adminPreviewSub:
      'सध्या केवळ प्रीव्ह्यू मोडमध्ये — समिती भूमिका आणि सेटिंग्ज बदलण्यासाठी साइन इन करा',
    downloadBackup: 'बॅकअप डाउनलोड करा',
    tabRbac: 'भूमिका अधिकार',
    tabUsers: 'वापरकर्ता खाती',
    tabSettings: 'मंडळ सेटिंग्ज',
    tabAudit: 'ऑडिट लॉग',
    rbacMatrixTitle: 'भूमिका-आधारित प्रवेश नियंत्रण (RBAC)',
    rbacMatrixSub: 'प्रत्येक API विनंतीवर सर्व्हरद्वारे अधिकारांची खात्री केली जाते',
    authorizedAccountsTitle: 'अधिकृत समिती वापरकर्ता खाती',
    createAccountBtn: 'खाते तयार करा',
    mandalProfileTitle: 'मंडळ माहिती व उत्सव सेटिंग्ज',
    saveSettingsBtn: 'सेटिंग्ज जतन करा',
    auditTrailTitle: 'सुरक्षा व आर्थिक ऑडिट नोंदी',
    auditTrailSub: 'सर्व आर्थिक बदल, मंजुरी आणि वापरकर्ता कृतींची कालक्रमानुसार नोंद',

    // Interactive Shell, Notifications & Year Switcher
    collapseSidebar: 'मेनू लहान करा',
    expandSidebar: 'मेनू मोठा करा',
    notificationsTitle: 'मंडळ सूचना व अद्यतने',
    noNotifications: 'सर्व कार्ये अद्ययावत आहेत! सध्या कोणत्याही प्रलंबित सूचना नाहीत.',
    mobileMenuLabel: 'मेनू',
    festivalYearLabel: 'उत्सव वर्ष',
    allYearsFilter: 'सर्व वर्षे',
    nextReceiptPreview: 'पुढील पावती क्रमांक',
    projectedCollection: 'अंदाजित एकूण देणगी',
    projectedBalance: 'या खर्चानंतर शिल्लक निधी',
    balanceWarningNegative: 'हा खर्च सध्याच्या उपलब्ध शिल्लक निधीपेक्षा जास्त आहे.',
    dragDropBillHint: 'बिलाचा फोटो किंवा PDF येथे ड्रॅग-ड्रॉप करा किंवा निवडण्यासाठी क्लिक करा',
    removeAttachment: 'फाइल काढा',

    // Bappa's Assistant Chatbot
    askBappaLabel: 'बाप्पा सहाय्यक 🧡',
    bappaTitle: 'बाप्पा सहाय्यक',
    bappaSubtitle: 'AI मंडळ मार्गदर्शक व बिल स्कॅनर',
    bappaWelcome:
      'गणपती बाप्पा मोरया! मला मंडळाची शिल्लक रक्कम, देणग्या, प्रलंबित खर्च किंवा समिती सभासदांबद्दल विचारा — किंवा पावती/बिलाचा फोटो अथवा PDF येथे ड्रॉप करा, मी तपशील काढून थेट जतन करण्यास मदत करीन.',
    bappaPlaceholder: 'शिल्लक, देणग्या, सभासद विचारा किंवा बिल ड्रॉप करा...',
    bappaMinimize: 'लहान करा',
    bappaClose: 'सहाय्यक बंद करा',
    bappaUploadTooltip: 'बिल, पावती किंवा NOC अपलोड करा (PNG, JPG, WebP, PDF)',
    bappaDropPrompt: 'पावती, विक्रेता बिल किंवा परवाना येथे ड्रॉप करा',
    bappaUploadingStatus: 'दस्तऐवज अपलोड होत आहे...',
    bappaAnalyzingStatus: 'Gemini AI द्वारे तपशील वाचत आहे...',
    bappaExtractedTitle: 'काढलेला तपशील — जतन करण्यापूर्वी तपासा',
    bappaConfirmSave: 'पुष्टी करा व जतन करा',
    bappaEditFields: 'बदल करा',
    bappaDoneEditing: 'बदल पूर्ण',
    bappaRecordSaved: 'मंडळ डेटाबेसमध्ये यशस्वीरित्या जतन झाले!',
    bappaSignInToSave: 'तपशील जतन करण्यासाठी कृपया तुमच्या समिती खात्याने साइन इन करा.',
    bappaQuickPrompt1: 'सध्याची शिल्लक व प्रलंबित खर्च दाखवा',
    bappaQuickPrompt2: 'अलीकडील देणग्या व प्रमुख विभागांचा आढावा द्या',
    bappaQuickPrompt3: 'मंडळात सध्या किती सक्रिय सभासद आहेत?',
  },
} as const;

export type TranslationKey = keyof typeof TRANSLATIONS.en;

const STATUS_MR: Record<string, string> = {
  active: 'सक्रिय',
  inactive: 'निष्क्रिय',
  honorary: 'मानद',
  completed: 'पूर्ण',
  pending: 'प्रलंबित',
  approved: 'मंजूर',
  rejected: 'नाकारले',
  upcoming: 'आगामी',
  ongoing: 'सुरू आहे',
  cancelled: 'रद्द',
  'in progress': 'प्रगतीपथावर',
  urgent: 'तातडीचे',
  high: 'उच्च',
  medium: 'मध्यम',
  low: 'कमी',
  'on duty': 'कर्तव्यावर',
  excellent: 'उत्कृष्ट',
  good: 'चांगले',
  'needs repair': 'दुरुस्ती आवश्यक',
  damaged: 'खराब',
};

const ROLE_MR: Record<string, string> = {
  'Super Admin': 'मुख्य प्रशासक',
  Treasurer: 'खजिनदार',
  Secretary: 'सचिव',
  'Committee Member': 'समिती सदस्य',
  Viewer: 'प्रेक्षक',
};

interface I18nContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  toggleLang: () => void;
  t: (key: TranslationKey) => string;
  tStatus: (status: string) => string;
  tRole: (role: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Language>(() => {
    if (typeof window === 'undefined') return 'en';
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return saved === 'mr' ? 'mr' : 'en';
  });

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEY, lang);
    document.documentElement.lang = lang === 'mr' ? 'mr' : 'en';
  }, [lang]);

  const value = useMemo<I18nContextValue>(() => {
    const setLang = (next: Language) => setLangState(next);
    const toggleLang = () => setLangState((prev) => (prev === 'en' ? 'mr' : 'en'));
    const t = (key: TranslationKey) => TRANSLATIONS[lang][key] ?? TRANSLATIONS.en[key];
    const tStatus = (status: string) => {
      if (lang === 'en') return status;
      return STATUS_MR[status.toLowerCase()] ?? status;
    };
    const tRole = (role: string) => {
      if (lang === 'en') return role;
      return ROLE_MR[role] ?? role;
    };
    return { lang, setLang, toggleLang, t, tStatus, tRole };
  }, [lang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within a LanguageProvider');
  }
  return ctx;
}
