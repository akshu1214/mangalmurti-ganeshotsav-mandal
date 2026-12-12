import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AiConversation,
  AiMessage,
  AuditLog,
  AuthUser,
  CommitteeTask,
  Donation,
  Expense,
  FestivalEvent,
  FestivalYearConfig,
  GalleryItem,
  InventoryItem,
  MandalDocument,
  MandalSettings,
  Member,
  UserRole,
  VisitorLog,
  Volunteer,
} from '../src/types/mandal.ts';
import type { StoredOtpChallenge } from './otp.ts';
import {
  fetchLatestDatabaseFromSupabase,
  flushSupabaseSync,
  hasPendingSupabaseSync,
  hydrateDatabaseFromSupabase,
  isSupabaseConfigured,
  queueSupabaseSync,
} from './supabaseStore.ts';

export interface StoredUser extends AuthUser {
  passwordHash: string;
}

export interface MandalDatabase {
  users: StoredUser[];
  otpChallenges?: StoredOtpChallenge[];
  settings: MandalSettings;
  festivalYears: FestivalYearConfig[];
  members: Member[];
  donations: Donation[];
  expenses: Expense[];
  events: FestivalEvent[];
  inventory: InventoryItem[];
  tasks: CommitteeTask[];
  visitors: VisitorLog[];
  volunteers: Volunteer[];
  gallery: GalleryItem[];
  documents: MandalDocument[];
  auditLogs: AuditLog[];
  aiConversations: AiConversation[];
  aiMessages: AiMessage[];
}

function createDefaultFestivalYears(): FestivalYearConfig[] {
  return [
    {
      year: 2022,
      openingBalance: 45000,
      useAutoCarryForward: false,
      notes: 'Post-pandemic community Ganeshotsav revival',
      createdAt: '2022-08-01T09:00:00.000Z',
    },
    {
      year: 2023,
      useAutoCarryForward: true,
      notes: 'Eco-friendly clay idol & floral mandap year',
      createdAt: '2023-08-01T09:00:00.000Z',
    },
    {
      year: 2024,
      useAutoCarryForward: true,
      notes: '40th Ruby Jubilee Ganeshotsav celebrations',
      createdAt: '2024-08-01T09:00:00.000Z',
    },
    {
      year: 2025,
      useAutoCarryForward: true,
      notes: 'Community Annadan & heritage brass lamp restoration',
      createdAt: '2025-08-01T09:00:00.000Z',
    },
    {
      year: 2026,
      useAutoCarryForward: true,
      notes: 'Current Ganeshotsav financial year',
      createdAt: '2026-07-01T09:00:00.000Z',
    },
  ];
}

function createHistoricalSeedDonations(): Donation[] {
  return [
    // 2025 Historical Donations
    {
      id: 'don-2025-1',
      receiptNo: '25-001',
      festivalYear: 2025,
      donorName: 'Chitale Bandhu Heritage Trust',
      donorPhone: '+91 98221 00912',
      amount: 110000,
      date: '2025-08-18',
      paymentMethod: 'Bank Transfer',
      category: 'Idol & Mandap Sponsor',
      purpose: '2025 Eco-Friendly Murti & Timber Mandap',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2025-08-18T10:00:00.000Z',
    },
    {
      id: 'don-2025-2',
      receiptNo: '25-002',
      festivalYear: 2025,
      donorName: 'Deshpande Jewellers Pvt Ltd',
      donorPhone: '+91 98220 88410',
      amount: 65000,
      date: '2025-08-22',
      paymentMethod: 'Cheque',
      category: 'Decoration Sponsor',
      purpose: 'Marigold Floral Torans & Mandap Lighting',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2025-08-22T11:30:00.000Z',
    },
    {
      id: 'don-2025-3',
      receiptNo: '25-003',
      festivalYear: 2025,
      donorName: 'Rahul Patil',
      donorPhone: '+91 98230 14420',
      amount: 11000,
      date: '2025-08-28',
      paymentMethod: 'UPI',
      category: 'Mandal General Fund',
      purpose: 'Ganeshotsav Vargani Seva',
      status: 'Completed',
      recordedBy: 'Prashant Joshi',
      createdAt: '2025-08-28T15:10:00.000Z',
    },
    {
      id: 'don-2025-4',
      receiptNo: '25-004',
      festivalYear: 2025,
      donorName: 'Rajeshwar Kulkarni & Family',
      donorPhone: '+91 98220 11204',
      amount: 45000,
      date: '2025-09-01',
      paymentMethod: 'UPI',
      category: 'Annadan & Prasad',
      purpose: 'Mahaprasad & Modak Distribution',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2025-09-01T12:00:00.000Z',
    },
    {
      id: 'don-2025-5',
      receiptNo: '25-005',
      festivalYear: 2025,
      donorName: 'Sahyadri Co-op Credit Society',
      donorPhone: '+91 98501 23490',
      amount: 90000,
      date: '2025-09-04',
      paymentMethod: 'Bank Transfer',
      category: 'Mandal General Fund',
      purpose: 'Annual Ganeshotsav & Social Initiative',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2025-09-04T09:30:00.000Z',
    },
    {
      id: 'don-2025-6',
      receiptNo: '25-006',
      festivalYear: 2025,
      donorName: 'Sneha Shinde',
      donorPhone: '+91 97654 90211',
      amount: 5100,
      date: '2025-09-06',
      paymentMethod: 'Cash',
      category: 'Aarti Seva',
      purpose: 'Evening Maha Aarti Prasad',
      status: 'Completed',
      recordedBy: 'Prashant Joshi',
      createdAt: '2025-09-06T19:00:00.000Z',
    },
    {
      id: 'don-2025-7',
      receiptNo: '25-007',
      festivalYear: 2025,
      donorName: 'Sadashiv Peth Merchants Association',
      donorPhone: '+91 98229 66102',
      amount: 55000,
      date: '2025-09-10',
      paymentMethod: 'Cash',
      category: 'Mandal General Fund',
      purpose: 'Community Market Collection',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2025-09-10T16:45:00.000Z',
    },

    // 2024 Historical Donations (40th Ruby Jubilee)
    {
      id: 'don-2024-1',
      receiptNo: '24-001',
      festivalYear: 2024,
      donorName: 'Chitale Bandhu Heritage Trust',
      donorPhone: '+91 98221 00912',
      amount: 120000,
      date: '2024-08-20',
      paymentMethod: 'Bank Transfer',
      category: 'Idol & Mandap Sponsor',
      purpose: '40th Year Ruby Jubilee Grand Mandap',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2024-08-20T10:15:00.000Z',
    },
    {
      id: 'don-2024-2',
      receiptNo: '24-002',
      festivalYear: 2024,
      donorName: 'Deshpande Jewellers Pvt Ltd',
      donorPhone: '+91 98220 88410',
      amount: 70000,
      date: '2024-08-29',
      paymentMethod: 'Cheque',
      category: 'Decoration Sponsor',
      purpose: 'Ruby Jubilee Brass Deepmala & Flowers',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2024-08-29T11:00:00.000Z',
    },
    {
      id: 'don-2024-3',
      receiptNo: '24-003',
      festivalYear: 2024,
      donorName: 'Sneha Shinde',
      donorPhone: '+91 97654 90211',
      amount: 1100,
      date: '2024-09-07',
      paymentMethod: 'Cash',
      category: 'Mandal General Fund',
      purpose: 'Ganesh Chaturthi Seva',
      status: 'Completed',
      recordedBy: 'Prashant Joshi',
      createdAt: '2024-09-07T14:00:00.000Z',
    },
    {
      id: 'don-2024-4',
      receiptNo: '24-004',
      festivalYear: 2024,
      donorName: 'Rahul Patil',
      donorPhone: '+91 98230 14420',
      amount: 7500,
      date: '2024-09-09',
      paymentMethod: 'UPI',
      category: 'Annadan & Prasad',
      purpose: 'Annadan Contribution',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2024-09-09T12:20:00.000Z',
    },
    {
      id: 'don-2024-5',
      receiptNo: '24-005',
      festivalYear: 2024,
      donorName: 'Sahyadri Co-op Credit Society',
      donorPhone: '+91 98501 23490',
      amount: 95000,
      date: '2024-09-11',
      paymentMethod: 'Bank Transfer',
      category: 'Mandal General Fund',
      purpose: 'Ruby Jubilee Community Welfare Grant',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2024-09-11T10:30:00.000Z',
    },
    {
      id: 'don-2024-6',
      receiptNo: '24-006',
      festivalYear: 2024,
      donorName: 'Amit Joshi',
      donorPhone: '+91 98502 66180',
      amount: 5100,
      date: '2024-09-13',
      paymentMethod: 'UPI',
      category: 'Cultural Event',
      purpose: 'Atharvashirsha & Cultural Program',
      status: 'Completed',
      recordedBy: 'Prashant Joshi',
      createdAt: '2024-09-13T18:00:00.000Z',
    },
    {
      id: 'don-2024-7',
      receiptNo: '24-007',
      festivalYear: 2024,
      donorName: 'Sadashiv Peth Merchants Association',
      donorPhone: '+91 98229 66102',
      amount: 60000,
      date: '2024-09-15',
      paymentMethod: 'Cash',
      category: 'Mandal General Fund',
      purpose: 'Annual Merchant Vargani',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2024-09-15T16:00:00.000Z',
    },

    // 2023 Historical Donations
    {
      id: 'don-2023-1',
      receiptNo: '23-001',
      festivalYear: 2023,
      donorName: 'Chitale Bandhu Heritage Trust',
      donorPhone: '+91 98221 00912',
      amount: 95000,
      date: '2023-09-05',
      paymentMethod: 'Bank Transfer',
      category: 'Idol & Mandap Sponsor',
      purpose: 'Shadu Mati Idol & Pavilion',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2023-09-05T10:00:00.000Z',
    },
    {
      id: 'don-2023-2',
      receiptNo: '23-002',
      festivalYear: 2023,
      donorName: 'Amit Joshi',
      donorPhone: '+91 98502 66180',
      amount: 2100,
      date: '2023-09-19',
      paymentMethod: 'UPI',
      category: 'Mandal General Fund',
      purpose: 'Ganesh Chaturthi Vargani',
      status: 'Completed',
      recordedBy: 'Prashant Joshi',
      createdAt: '2023-09-19T11:30:00.000Z',
    },
    {
      id: 'don-2023-3',
      receiptNo: '23-003',
      festivalYear: 2023,
      donorName: 'Rahul Patil',
      donorPhone: '+91 98230 14420',
      amount: 6500,
      date: '2023-09-21',
      paymentMethod: 'Cash',
      category: 'Aarti Seva',
      purpose: 'Aarti & Modak Seva',
      status: 'Completed',
      recordedBy: 'Prashant Joshi',
      createdAt: '2023-09-21T17:15:00.000Z',
    },
    {
      id: 'don-2023-4',
      receiptNo: '23-004',
      festivalYear: 2023,
      donorName: 'Deshpande Jewellers Pvt Ltd',
      donorPhone: '+91 98220 88410',
      amount: 55000,
      date: '2023-09-22',
      paymentMethod: 'Cheque',
      category: 'Decoration Sponsor',
      purpose: 'Floral Decoration Support',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2023-09-22T12:00:00.000Z',
    },
    {
      id: 'don-2023-5',
      receiptNo: '23-005',
      festivalYear: 2023,
      donorName: 'Sahyadri Co-op Credit Society',
      donorPhone: '+91 98501 23490',
      amount: 80000,
      date: '2023-09-24',
      paymentMethod: 'Bank Transfer',
      category: 'Mandal General Fund',
      purpose: 'Festival & Blood Camp Sponsorship',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2023-09-24T09:40:00.000Z',
    },
    {
      id: 'don-2023-6',
      receiptNo: '23-006',
      festivalYear: 2023,
      donorName: 'Rajeshwar Kulkarni & Family',
      donorPhone: '+91 98220 11204',
      amount: 35000,
      date: '2023-09-25',
      paymentMethod: 'Cash',
      category: 'Annadan & Prasad',
      purpose: 'Mahaprasad Seva',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2023-09-25T14:00:00.000Z',
    },

    // 2022 Historical Donations
    {
      id: 'don-2022-1',
      receiptNo: '22-001',
      festivalYear: 2022,
      donorName: 'Rahul Patil',
      donorPhone: '+91 98230 14420',
      amount: 5000,
      date: '2022-08-31',
      paymentMethod: 'Cash',
      category: 'Mandal General Fund',
      purpose: 'Ganeshotsav Vargani 2022',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2022-08-31T10:30:00.000Z',
    },
    {
      id: 'don-2022-2',
      receiptNo: '22-002',
      festivalYear: 2022,
      donorName: 'Chitale Bandhu Heritage Trust',
      donorPhone: '+91 98221 00912',
      amount: 85000,
      date: '2022-08-25',
      paymentMethod: 'Bank Transfer',
      category: 'Idol & Mandap Sponsor',
      purpose: 'Murti & Mandap Setup 2022',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2022-08-25T11:00:00.000Z',
    },
    {
      id: 'don-2022-3',
      receiptNo: '22-003',
      festivalYear: 2022,
      donorName: 'Sahyadri Co-op Credit Society',
      donorPhone: '+91 98501 23490',
      amount: 70000,
      date: '2022-09-02',
      paymentMethod: 'Bank Transfer',
      category: 'Mandal General Fund',
      purpose: 'Annual Ganeshotsav Grant',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2022-09-02T10:00:00.000Z',
    },
    {
      id: 'don-2022-4',
      receiptNo: '22-004',
      festivalYear: 2022,
      donorName: 'Deshpande Jewellers Pvt Ltd',
      donorPhone: '+91 98220 88410',
      amount: 45000,
      date: '2022-09-04',
      paymentMethod: 'Cash',
      category: 'Decoration Sponsor',
      purpose: 'Mandap Flowers & Garlands',
      status: 'Completed',
      recordedBy: 'Sunita Deshmukh',
      createdAt: '2022-09-04T13:15:00.000Z',
    },
    {
      id: 'don-2022-5',
      receiptNo: '22-005',
      festivalYear: 2022,
      donorName: 'Rajeshwar Kulkarni & Family',
      donorPhone: '+91 98220 11204',
      amount: 25000,
      date: '2022-09-06',
      paymentMethod: 'UPI',
      category: 'Annadan & Prasad',
      purpose: 'Community Prasad Distribution',
      status: 'Completed',
      recordedBy: 'Prashant Joshi',
      createdAt: '2022-09-06T16:20:00.000Z',
    },
  ];
}

function createHistoricalSeedExpenses(): Expense[] {
  return [
    // 2025 Expenses
    {
      id: 'exp-2025-1',
      title: '2025 Shadu Mati Idol & Mandap Pavilion',
      festivalYear: 2025,
      quantity: 1,
      unitPrice: 182000,
      amount: 182000,
      date: '2025-08-24',
      category: 'Idol & Mandap',
      description: 'Idol sculpting and waterproof pavilion fabrication',
      vendorName: 'Sahyadri Mandap Decorators',
      paymentMethod: 'Bank Transfer',
      status: 'Approved',
      submittedBy: 'Vikramaditya Bhosale',
      approvedBy: 'Sunita Deshmukh',
      createdAt: '2025-08-24T12:00:00.000Z',
    },
    {
      id: 'exp-2025-2',
      title: '2025 Floral Decoration, Sound & Lighting',
      festivalYear: 2025,
      quantity: 1,
      unitPrice: 84000,
      amount: 84000,
      date: '2025-09-02',
      category: 'Decoration & Flowers',
      description: '10-day fresh flowers, acoustic sound, and LED lights',
      vendorName: 'Swaranad Audio & Lighting',
      paymentMethod: 'UPI',
      status: 'Approved',
      submittedBy: 'Aditya Sawant',
      approvedBy: 'Sunita Deshmukh',
      createdAt: '2025-09-02T15:00:00.000Z',
    },
    {
      id: 'exp-2025-3',
      title: '2025 Annadan Mahaprasad & Modak',
      festivalYear: 2025,
      quantity: 1,
      unitPrice: 56000,
      amount: 56000,
      date: '2025-09-08',
      category: 'Prasad & Annadan',
      description: 'Daily prasad and community Annadan groceries',
      vendorName: 'Annapurna Catering & Provisioners',
      paymentMethod: 'UPI',
      status: 'Approved',
      submittedBy: 'Meera Gokhale',
      approvedBy: 'Sunita Deshmukh',
      createdAt: '2025-09-08T18:00:00.000Z',
    },

    // 2024 Expenses
    {
      id: 'exp-2024-1',
      title: 'Ruby Jubilee Murti & Heritage Mandap',
      festivalYear: 2024,
      quantity: 1,
      unitPrice: 176000,
      amount: 176000,
      date: '2024-09-01',
      category: 'Idol & Mandap',
      description: '40th anniversary wooden temple mandap and clay idol',
      vendorName: 'Sahyadri Mandap Decorators',
      paymentMethod: 'Bank Transfer',
      status: 'Approved',
      submittedBy: 'Vikramaditya Bhosale',
      approvedBy: 'Sunita Deshmukh',
      createdAt: '2024-09-01T10:00:00.000Z',
    },
    {
      id: 'exp-2024-2',
      title: 'Ruby Jubilee Flowers, Cultural Night & Prasad',
      festivalYear: 2024,
      quantity: 1,
      unitPrice: 118000,
      amount: 118000,
      date: '2024-09-12',
      category: 'Prasad & Annadan',
      description: 'Annadan feast, floral garlands, and classical concert',
      vendorName: 'Annapurna Catering & Provisioners',
      paymentMethod: 'UPI',
      status: 'Approved',
      submittedBy: 'Meera Gokhale',
      approvedBy: 'Sunita Deshmukh',
      createdAt: '2024-09-12T17:00:00.000Z',
    },

    // 2023 Expenses
    {
      id: 'exp-2023-1',
      title: '2023 Ganpati Murti & Mandap Setup',
      festivalYear: 2023,
      quantity: 1,
      unitPrice: 148000,
      amount: 148000,
      date: '2023-09-14',
      category: 'Idol & Mandap',
      description: 'Shadu mati idol and mandap frame',
      vendorName: 'Sahyadri Mandap Decorators',
      paymentMethod: 'Bank Transfer',
      status: 'Approved',
      submittedBy: 'Vikramaditya Bhosale',
      approvedBy: 'Sunita Deshmukh',
      createdAt: '2023-09-14T10:00:00.000Z',
    },
    {
      id: 'exp-2023-2',
      title: '2023 Flowers, Lighting & Prasad',
      festivalYear: 2023,
      quantity: 1,
      unitPrice: 78000,
      amount: 78000,
      date: '2023-09-23',
      category: 'Decoration & Flowers',
      description: 'Garlands, lights, and daily Naivedya',
      vendorName: 'Market Yard Pushpa Bhandar',
      paymentMethod: 'Cash',
      status: 'Approved',
      submittedBy: 'Meera Gokhale',
      approvedBy: 'Sunita Deshmukh',
      createdAt: '2023-09-23T14:00:00.000Z',
    },

    // 2022 Expenses
    {
      id: 'exp-2022-1',
      title: '2022 Idol, Mandap & Sound Arrangement',
      festivalYear: 2022,
      quantity: 1,
      unitPrice: 132000,
      amount: 132000,
      date: '2022-08-29',
      category: 'Idol & Mandap',
      description: 'Murti and community pavilion setup',
      vendorName: 'Sahyadri Mandap Decorators',
      paymentMethod: 'Bank Transfer',
      status: 'Approved',
      submittedBy: 'Vikramaditya Bhosale',
      approvedBy: 'Sunita Deshmukh',
      createdAt: '2022-08-29T10:00:00.000Z',
    },
    {
      id: 'exp-2022-2',
      title: '2022 Floral Garlands & Community Prasad',
      festivalYear: 2022,
      quantity: 1,
      unitPrice: 64000,
      amount: 64000,
      date: '2022-09-05',
      category: 'Prasad & Annadan',
      description: 'Daily garlands, modak naivedya, and prasad distribution',
      vendorName: 'Annapurna Catering & Provisioners',
      paymentMethod: 'Cash',
      status: 'Approved',
      submittedBy: 'Meera Gokhale',
      approvedBy: 'Sunita Deshmukh',
      createdAt: '2022-09-05T15:00:00.000Z',
    },
  ];
}

const IS_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR = IS_VERCEL
  ? path.join(os.tmpdir(), 'mangalmurti-mandal-data')
  : path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'mandal-db.json');

function createSeedDatabase(): MandalDatabase {
  return {
    users: [],
    festivalYears: createDefaultFestivalYears(),
    settings: {
      mandalName: 'Mangalmurti Ganeshotsav Mandal, Prakashnagar, Sangli',
      tagline: 'Prakashnagar, Sangli · Devotion, Heritage & Community Seva',
      registrationNumber: 'MH/SANGLI/PRK/04821',
      address: 'Prakashnagar, Sangli, Maharashtra 416416',
      contactPhone: '+91 98220 41184',
      contactEmail: 'office@mangalmurtimandal.org',
      festivalName: 'Ganeshotsav 2027',
      festivalStartDate: '2027-09-04',
      festivalEndDate: '2027-09-14',
      annualBudget: 850000,
      upiId: 'mangalmurtisangli@sbi',
    },
    members: [
      {
        id: 'mem-1',
        memberCode: 'GM-2026-001',
        name: 'Rajeshwar Kulkarni',
        phone: '+91 98220 11204',
        email: 'rajeshwar.kulkarni@example.in',
        address: '42 Kumthekar Road, Sadashiv Peth, Pune',
        role: 'President',
        designation: 'Mandal Adhyaksha',
        joiningDate: '2014-08-12',
        status: 'Active',
        bloodGroup: 'O+',
        notes: 'Leads overall festival permissions, civic liaison, and senior advisory.',
        createdAt: '2026-01-10T09:00:00.000Z',
      },
      {
        id: 'mem-2',
        memberCode: 'GM-2026-002',
        name: 'Sunita Deshmukh',
        phone: '+91 98231 55409',
        email: 'sunita.deshmukh@example.in',
        address: '18 Perugate Lane, Sadashiv Peth, Pune',
        role: 'Treasurer',
        designation: 'Chief Khajindar',
        joiningDate: '2016-07-20',
        status: 'Active',
        bloodGroup: 'A+',
        notes: 'Oversees receipt books, bank deposits, and annual charity audit.',
        createdAt: '2026-01-11T09:00:00.000Z',
      },
      {
        id: 'mem-3',
        memberCode: 'GM-2026-003',
        name: 'Prashant Joshi',
        phone: '+91 98500 77812',
        email: 'prashant.joshi@example.in',
        address: '104 Shaniwar Peth, Near Omkareshwar, Pune',
        role: 'Secretary',
        designation: 'Karyavahak',
        joiningDate: '2017-08-01',
        status: 'Active',
        bloodGroup: 'B+',
        notes: 'Coordinates daily Aarti schedules, municipal NOCs, and volunteer shifts.',
        createdAt: '2026-01-12T09:00:00.000Z',
      },
      {
        id: 'mem-4',
        memberCode: 'GM-2026-004',
        name: 'Neha Patwardhan',
        phone: '+91 97654 32109',
        email: 'neha.patwardhan@example.in',
        address: '7 Prabhat Road, Deccan Gymkhana, Pune',
        role: 'Cultural Head',
        designation: 'Sanskrutik Pramukh',
        joiningDate: '2019-06-15',
        status: 'Active',
        bloodGroup: 'AB+',
        notes: 'Directs Atharvashirsha recitals, children competitions, and classical nights.',
        createdAt: '2026-01-15T09:00:00.000Z',
      },
      {
        id: 'mem-5',
        memberCode: 'GM-2026-005',
        name: 'Vikramaditya Bhosale',
        phone: '+91 98901 66234',
        email: 'vikram.bhosale@example.in',
        address: '29 Bajirao Road, Narayan Peth, Pune',
        role: 'Decoration Lead',
        designation: 'Mandap & Sajavat Pramukh',
        joiningDate: '2018-08-05',
        status: 'Active',
        bloodGroup: 'O+',
        notes: 'Architects eco-friendly floral mandap theme and lighting layout.',
        createdAt: '2026-01-18T09:00:00.000Z',
      },
      {
        id: 'mem-6',
        memberCode: 'GM-2026-006',
        name: 'Meera Gokhale',
        phone: '+91 98224 88321',
        email: 'meera.gokhale@example.in',
        address: '55 Karve Road, Erandwane, Pune',
        role: 'Prasad Coordinator',
        designation: 'Annadan & Mahaprasad Lead',
        joiningDate: '2015-09-02',
        status: 'Active',
        bloodGroup: 'B-',
        notes: 'Manages daily Naivedya modak sourcing and Annadan community feast.',
        createdAt: '2026-01-20T09:00:00.000Z',
      },
      {
        id: 'mem-7',
        memberCode: 'GM-2026-007',
        name: 'Aditya Sawant',
        phone: '+91 99210 44981',
        email: 'aditya.sawant@example.in',
        address: '12 Kothrud Stand, Kothrud, Pune',
        role: 'Logistics & Audio',
        designation: 'Sound & Inventory Head',
        joiningDate: '2021-07-10',
        status: 'Active',
        bloodGroup: 'A+',
        notes: 'Maintains Mandal audio gear, brass lamps, and electrical safety checks.',
        createdAt: '2026-02-01T09:00:00.000Z',
      },
      {
        id: 'mem-8',
        memberCode: 'GM-2026-008',
        name: 'Shraddha Kulkarni',
        phone: '+91 98812 19044',
        email: 'shraddha.k@example.in',
        address: '88 FC Road, Shivajinagar, Pune',
        role: 'Volunteer Lead',
        designation: 'Swayamsevak Coordinator',
        joiningDate: '2022-08-18',
        status: 'Active',
        bloodGroup: 'O-',
        notes: 'Coordinates youth volunteers, senior citizen darshan queue, and first-aid desk.',
        createdAt: '2026-02-04T09:00:00.000Z',
      },
      {
        id: 'mem-9',
        memberCode: 'GM-2026-009',
        name: 'Madhavrao Chitale',
        phone: '+91 98221 00912',
        email: 'madhavrao.chitale@example.in',
        address: '3 Tilak Road, Sadashiv Peth, Pune',
        role: 'Patron',
        designation: 'Founding Advisory Member',
        joiningDate: '1984-08-30',
        status: 'Honorary',
        bloodGroup: 'A-',
        notes: 'Founding trustee guiding Mandal rituals and community scholarship initiatives.',
        createdAt: '2026-02-06T09:00:00.000Z',
      },
      {
        id: 'mem-10',
        memberCode: 'GM-2026-010',
        name: 'Rohan Marathe',
        phone: '+91 97661 45320',
        email: 'rohan.marathe@example.in',
        address: '61 Sinhagad Road, Parvati, Pune',
        role: 'Committee Member',
        designation: 'Digital & Photography Lead',
        joiningDate: '2023-07-22',
        status: 'Active',
        bloodGroup: 'B+',
        notes: 'Archives yearly festival photos, live Aarti streams, and community bulletins.',
        createdAt: '2026-02-10T09:00:00.000Z',
      },
      {
        id: 'mem-11',
        memberCode: 'GM-2026-011',
        name: 'Kavita Phadke',
        phone: '+91 98234 71208',
        email: 'kavita.phadke@example.in',
        address: '14 Law College Road, Pune',
        role: 'Committee Member',
        designation: 'Mahila Vibhag Representative',
        joiningDate: '2020-08-11',
        status: 'Active',
        bloodGroup: 'AB-',
        notes: 'Leads Haldi-Kunku gathering and women Atharvashirsha sahasravartan.',
        createdAt: '2026-02-12T09:00:00.000Z',
      },
      {
        id: 'mem-12',
        memberCode: 'GM-2026-012',
        name: 'Sandeep More',
        phone: '+91 98509 30211',
        email: 'sandeep.more@example.in',
        address: '92 Swargate Corner, Pune',
        role: 'Committee Member',
        designation: 'Security & Traffic Steward',
        joiningDate: '2021-08-29',
        status: 'Inactive',
        bloodGroup: 'O+',
        notes: 'Currently on work relocation; assists during Anant Chaturdashi visarjan.',
        createdAt: '2026-02-14T09:00:00.000Z',
      },
    ],
    donations: [
      {
        id: 'don-1',
        receiptNo: 'RCP-2026-001',
        donorName: 'Chitale Bandhu Heritage Trust',
        donorPhone: '+91 98221 00912',
        donorEmail: 'trust@chitaleheritage.example.in',
        donorAddress: 'Bajirao Road, Pune',
        memberId: 'mem-9',
        amount: 125000,
        date: '2026-07-15',
        paymentMethod: 'Bank Transfer',
        category: 'Idol & Mandap Sponsor',
        purpose: 'Eco-friendly Shadu Mati Murti & Timber Mandap',
        status: 'Completed',
        notes: 'NEFT Ref #UTIB2607159942',
        recordedBy: 'Sunita Deshmukh',
        createdAt: '2026-07-15T10:30:00.000Z',
      },
      {
        id: 'don-2',
        receiptNo: 'RCP-2026-002',
        donorName: 'Deshpande Jewellers Pvt Ltd',
        donorPhone: '+91 98220 88410',
        donorEmail: 'accounts@deshpandejewels.example.in',
        donorAddress: 'Laxmi Road, Pune',
        amount: 75000,
        date: '2026-08-02',
        paymentMethod: 'Cheque',
        category: 'Decoration Sponsor',
        purpose: 'Fresh Marigold Floral Torans & Brass Lamp Lighting',
        status: 'Completed',
        notes: 'Cheque #402918 cleared via SBI Tilak Road',
        recordedBy: 'Sunita Deshmukh',
        createdAt: '2026-08-02T11:15:00.000Z',
      },
      {
        id: 'don-3',
        receiptNo: 'RCP-2026-003',
        donorName: 'Rajeshwar Kulkarni & Family',
        donorPhone: '+91 98220 11204',
        donorEmail: 'rajeshwar.kulkarni@example.in',
        donorAddress: 'Sadashiv Peth, Pune',
        memberId: 'mem-1',
        amount: 51000,
        date: '2026-08-18',
        paymentMethod: 'UPI',
        category: 'Annadan & Prasad',
        purpose: 'Mahaprasad & 2,100 Ukadiche Modak Seva',
        status: 'Completed',
        notes: 'UPI Ref #623088192044',
        recordedBy: 'Sunita Deshmukh',
        createdAt: '2026-08-18T14:20:00.000Z',
      },
      {
        id: 'don-4',
        receiptNo: 'RCP-2026-004',
        donorName: 'Sahyadri Co-op Credit Society',
        donorPhone: '+91 98501 23490',
        donorEmail: 'csr@sahyadricoop.example.in',
        donorAddress: 'Tilak Road, Pune',
        amount: 100000,
        date: '2026-09-01',
        paymentMethod: 'Bank Transfer',
        category: 'Mandal General Fund',
        purpose: 'Annual Ganeshotsav & Community Blood Donation Camp',
        status: 'Completed',
        notes: 'RTGS Ref #SBIN2609013811',
        recordedBy: 'Sunita Deshmukh',
        createdAt: '2026-09-01T09:45:00.000Z',
      },
      {
        id: 'don-5',
        receiptNo: 'RCP-2026-005',
        donorName: 'Dr. Anjali & Milind Joshi',
        donorPhone: '+91 98230 91822',
        donorEmail: 'anjali.joshi@example.in',
        donorAddress: 'Deccan Gymkhana, Pune',
        amount: 21000,
        date: '2026-09-08',
        paymentMethod: 'UPI',
        category: 'Aarti Seva',
        purpose: 'Ganesh Chaturthi Sthapana Maha Aarti Yajman',
        status: 'Completed',
        recordedBy: 'Prashant Joshi',
        createdAt: '2026-09-08T17:10:00.000Z',
      },
      {
        id: 'don-6',
        receiptNo: 'RCP-2026-006',
        donorName: 'Meera Gokhale',
        donorPhone: '+91 98224 88321',
        donorEmail: 'meera.gokhale@example.in',
        donorAddress: 'Erandwane, Pune',
        memberId: 'mem-6',
        amount: 15001,
        date: '2026-09-12',
        paymentMethod: 'Cash',
        category: 'Annadan & Prasad',
        purpose: 'Rishi Panchami Community Prasad Distribution',
        status: 'Completed',
        recordedBy: 'Sunita Deshmukh',
        createdAt: '2026-09-12T12:00:00.000Z',
      },
      {
        id: 'don-7',
        receiptNo: 'RCP-2026-007',
        donorName: 'Kulkarni Hardware & Electricals',
        donorPhone: '+91 97650 81234',
        donorAddress: 'Budhwar Peth, Pune',
        amount: 35000,
        date: '2026-09-14',
        paymentMethod: 'UPI',
        category: 'Cultural Event',
        purpose: 'Classical Percussion & Dhol-Tasha Pathak Support',
        status: 'Completed',
        recordedBy: 'Sunita Deshmukh',
        createdAt: '2026-09-14T16:40:00.000Z',
      },
      {
        id: 'don-8',
        receiptNo: 'RCP-2026-008',
        donorName: 'Sadashiv Peth Merchants Association',
        donorPhone: '+91 98229 66102',
        donorAddress: 'Kumthekar Road, Pune',
        amount: 65000,
        date: '2026-09-16',
        paymentMethod: 'Bank Transfer',
        category: 'Mandal General Fund',
        purpose: 'Festival Operations & Eco-Visarjan Tank Arrangement',
        status: 'Completed',
        recordedBy: 'Sunita Deshmukh',
        createdAt: '2026-09-16T11:30:00.000Z',
      },
      {
        id: 'don-9',
        receiptNo: 'RCP-2026-009',
        donorName: 'Neha Patwardhan',
        donorPhone: '+91 97654 32109',
        donorEmail: 'neha.patwardhan@example.in',
        memberId: 'mem-4',
        amount: 11000,
        date: '2026-09-19',
        paymentMethod: 'UPI',
        category: 'Cultural Event',
        purpose: 'Children Drawing & Shloka Recitation Prizes',
        status: 'Completed',
        recordedBy: 'Prashant Joshi',
        createdAt: '2026-09-19T15:00:00.000Z',
      },
      {
        id: 'don-10',
        receiptNo: 'RCP-2026-010',
        donorName: 'Vikramaditya Bhosale',
        donorPhone: '+91 98901 66234',
        memberId: 'mem-5',
        amount: 25000,
        date: '2026-10-05',
        paymentMethod: 'Bank Transfer',
        category: 'Mandal General Fund',
        purpose: 'Post-Festival Storage & Brass Lamp Restoration',
        status: 'Completed',
        recordedBy: 'Sunita Deshmukh',
        createdAt: '2026-10-05T10:15:00.000Z',
      },
      {
        id: 'don-11',
        receiptNo: 'RCP-2026-011',
        donorName: 'Omkar Sweets & Farsan',
        donorPhone: '+91 98223 44120',
        donorAddress: 'Tilak Road, Pune',
        amount: 31000,
        date: '2026-11-12',
        paymentMethod: 'UPI',
        category: 'Annadan & Prasad',
        purpose: 'Advance Pledge for 2027 Ganeshotsav Modak Seva',
        status: 'Completed',
        recordedBy: 'Sunita Deshmukh',
        createdAt: '2026-11-12T18:05:00.000Z',
      },
      {
        id: 'don-12',
        receiptNo: 'RCP-2026-012',
        donorName: 'Gajanan Realty & Builders',
        donorPhone: '+91 98220 77600',
        donorEmail: 'info@gajananrealty.example.in',
        donorAddress: 'JM Road, Pune',
        amount: 50000,
        date: '2026-12-08',
        paymentMethod: 'Cheque',
        category: 'Idol & Mandap Sponsor',
        purpose: '2027 Mandap Architecture Advance Commitment',
        status: 'Pending',
        notes: 'Post-dated cheque awaiting clearance',
        recordedBy: 'Sunita Deshmukh',
        createdAt: '2026-12-08T13:10:00.000Z',
      },
      {
        id: 'don-13',
        receiptNo: 'RCP-2026-013',
        donorName: 'Suhasini & Ramesh Kale',
        donorPhone: '+91 98503 19002',
        donorAddress: 'Narayan Peth, Pune',
        amount: 11001,
        date: '2026-12-10',
        paymentMethod: 'Cash',
        category: 'Aarti Seva',
        purpose: 'Sankashti Chaturthi Monthly Abhishek & Prasad',
        status: 'Completed',
        recordedBy: 'Prashant Joshi',
        createdAt: '2026-12-10T09:20:00.000Z',
      },
      ...createHistoricalSeedDonations(),
    ].map((d) => ({
      ...d,
      festivalYear: 'festivalYear' in d && d.festivalYear ? d.festivalYear : Number(d.date.slice(0, 4)) || 2026,
    })) as Donation[],
    expenses: [
      {
        id: 'exp-1',
        title: 'Eco-Friendly Shadu Mati Ganpati Murti (9 ft)',
        amount: 95000,
        date: '2026-08-10',
        category: 'Idol & Mandap',
        description: 'Hand-sculpted eco-friendly clay idol crafted with natural mineral pigments by Pen artisans.',
        vendorName: 'Shree Ganesh Kala Kendra, Pen',
        vendorPhone: '+91 98201 33412',
        paymentMethod: 'Bank Transfer',
        status: 'Approved',
        billName: 'Invoice_Murti_2026.pdf',
        submittedBy: 'Vikramaditya Bhosale',
        approvedBy: 'Sunita Deshmukh',
        approvedAt: '2026-08-11T10:00:00.000Z',
        createdAt: '2026-08-10T11:00:00.000Z',
      },
      {
        id: 'exp-2',
        title: 'Mandap Pavilion Fabrication & Waterproof Roofing',
        amount: 118000,
        date: '2026-08-25',
        category: 'Idol & Mandap',
        description: 'Complete wooden temple-style pavilion frame, stage decking, and fire-retardant tarpaulin.',
        vendorName: 'Sahyadri Mandap Decorators',
        vendorPhone: '+91 98225 60123',
        paymentMethod: 'Bank Transfer',
        status: 'Approved',
        billName: 'Mandap_Final_Bill.pdf',
        submittedBy: 'Vikramaditya Bhosale',
        approvedBy: 'Rajeshwar Kulkarni',
        approvedAt: '2026-08-26T09:30:00.000Z',
        createdAt: '2026-08-25T14:30:00.000Z',
      },
      {
        id: 'exp-3',
        title: 'Fresh Marigold, Hibiscus & Mango Leaf Garlands',
        amount: 46500,
        date: '2026-09-09',
        category: 'Decoration & Flowers',
        description: 'Daily fresh floral deliveries for 10 days including Sthapana arch and Visarjan palkhi.',
        vendorName: 'Market Yard Pushpa Bhandar',
        vendorPhone: '+91 97641 22019',
        paymentMethod: 'UPI',
        status: 'Approved',
        submittedBy: 'Vikramaditya Bhosale',
        approvedBy: 'Sunita Deshmukh',
        approvedAt: '2026-09-10T11:00:00.000Z',
        createdAt: '2026-09-09T17:00:00.000Z',
      },
      {
        id: 'exp-4',
        title: 'Sound System, Wireless Mics & Warm LED Lighting',
        amount: 54000,
        date: '2026-09-10',
        category: 'Sound & Lighting',
        description: '10-day acoustic speaker setup compliant with decibel norms plus warm architectural mandap lights.',
        vendorName: 'Swaranad Audio & Lighting',
        vendorPhone: '+91 98504 19822',
        paymentMethod: 'Bank Transfer',
        status: 'Approved',
        billName: 'Swaranad_GST_Bill.pdf',
        submittedBy: 'Aditya Sawant',
        approvedBy: 'Sunita Deshmukh',
        approvedAt: '2026-09-11T10:15:00.000Z',
        createdAt: '2026-09-10T16:15:00.000Z',
      },
      {
        id: 'exp-5',
        title: 'Daily Naivedya, Ukadiche Modak & Annadan Groceries',
        amount: 68200,
        date: '2026-09-15',
        category: 'Prasad & Annadan',
        description: 'Bulk rice, pure ghee, jaggery, fresh coconut, and eco-friendly leaf plates for 3,500 devotees.',
        vendorName: 'Annapurna Catering & Provisioners',
        vendorPhone: '+91 98228 99451',
        paymentMethod: 'UPI',
        status: 'Approved',
        submittedBy: 'Meera Gokhale',
        approvedBy: 'Sunita Deshmukh',
        approvedAt: '2026-09-16T08:45:00.000Z',
        createdAt: '2026-09-15T19:00:00.000Z',
      },
      {
        id: 'exp-6',
        title: 'Municipal NOC, Fire Extinguishers & CCTV Rental',
        amount: 24500,
        date: '2026-09-04',
        category: 'Permits & Security',
        description: '8 HD CCTV cameras with 15-day DVR backup, 6 ABC fire extinguishers, and civic permit fees.',
        vendorName: 'Rakshak Safety Systems',
        vendorPhone: '+91 98900 44112',
        paymentMethod: 'UPI',
        status: 'Approved',
        submittedBy: 'Prashant Joshi',
        approvedBy: 'Rajeshwar Kulkarni',
        approvedAt: '2026-09-05T10:00:00.000Z',
        createdAt: '2026-09-04T12:45:00.000Z',
      },
      {
        id: 'exp-7',
        title: 'Classical Music & Children Competition Trophies',
        amount: 28000,
        date: '2026-09-17',
        category: 'Cultural Programs',
        description: 'Honorarium for classical tabla-flute ensemble and 45 engraved brass trophies & certificates.',
        vendorName: 'Kalashree Cultural Events',
        vendorPhone: '+91 98233 11450',
        paymentMethod: 'Cash',
        status: 'Approved',
        submittedBy: 'Neha Patwardhan',
        approvedBy: 'Sunita Deshmukh',
        approvedAt: '2026-09-18T11:30:00.000Z',
        createdAt: '2026-09-17T20:10:00.000Z',
      },
      {
        id: 'exp-8',
        title: 'Temporary Electricity Meter & Silent DG Backup',
        amount: 19800,
        date: '2026-09-21',
        category: 'Utilities',
        description: 'MSEDCL temporary festival meter settlement and 15 kVA silent generator fuel charges.',
        vendorName: 'MSEDCL & PowerGen Rentals',
        vendorPhone: '+91 98220 30119',
        paymentMethod: 'Bank Transfer',
        status: 'Approved',
        submittedBy: 'Aditya Sawant',
        approvedBy: 'Sunita Deshmukh',
        approvedAt: '2026-09-22T15:00:00.000Z',
        createdAt: '2026-09-21T16:30:00.000Z',
      },
      {
        id: 'exp-9',
        title: 'Brass Samai Polishing & Storage Trunk Fabrication',
        amount: 14200,
        date: '2026-11-28',
        category: 'Miscellaneous',
        description: 'Annual restoration of 12 heritage brass lamps and moisture-proof storage trunks.',
        vendorName: 'Tambat Ali Brass Works',
        vendorPhone: '+91 98222 50911',
        paymentMethod: 'UPI',
        status: 'Pending',
        submittedBy: 'Aditya Sawant',
        createdAt: '2026-11-28T11:40:00.000Z',
      },
      {
        id: 'exp-10',
        title: '2027 Souvenir Calendar & Receipt Book Printing',
        amount: 18500,
        date: '2026-12-09',
        category: 'Miscellaneous',
        description: 'Printing 1,000 Mandal wall calendars and 50 serialized carbonless donation receipt books.',
        vendorName: 'Pragati Offset Printers',
        vendorPhone: '+91 98221 78100',
        paymentMethod: 'Bank Transfer',
        status: 'Pending',
        submittedBy: 'Prashant Joshi',
        createdAt: '2026-12-09T14:20:00.000Z',
      },
      ...createHistoricalSeedExpenses(),
    ].map((e) => ({
      ...e,
      festivalYear: 'festivalYear' in e && e.festivalYear ? e.festivalYear : Number(e.date.slice(0, 4)) || 2026,
    })) as Expense[],
    events: [
      {
        id: 'evt-1',
        name: 'Sankashti Chaturthi Maha Abhishek & Aarti',
        type: 'Aarti',
        date: '2026-12-27',
        startTime: '07:00',
        endTime: '09:30',
        venue: 'Mandal Sabhamandap, Sadashiv Peth',
        description: 'Monthly Sankashti Chaturthi Rudra Abhishek followed by collective Atharvashirsha and Modak Naivedya.',
        budget: 12000,
        actualSpend: 0,
        expectedAttendance: 320,
        actualAttendance: 0,
        coordinator: 'Prashant Joshi',
        status: 'Upcoming',
        isDailyAarti: true,
        createdAt: '2026-12-01T08:00:00.000Z',
      },
      {
        id: 'evt-2',
        name: 'Annual General Body & 2027 Theme Planning Meet',
        type: 'Meeting',
        date: '2026-12-20',
        startTime: '18:00',
        endTime: '20:30',
        venue: 'Mandal Office Hall',
        description: 'Review 2026 audited financial ledger, approve eco-mandap concept for 2027, and assign subcommittee leads.',
        budget: 5000,
        actualSpend: 0,
        expectedAttendance: 65,
        actualAttendance: 0,
        coordinator: 'Rajeshwar Kulkarni',
        status: 'Upcoming',
        createdAt: '2026-12-02T09:00:00.000Z',
      },
      {
        id: 'evt-3',
        name: 'Maghi Ganesh Jayanti Utsav & Mahaprasad',
        type: 'Prasad & Annadan',
        date: '2027-02-10',
        startTime: '11:30',
        endTime: '15:30',
        venue: 'Main Courtyard Pavilion',
        description: 'Janmotsav Aarti at noon followed by traditional Mahaprasad served to over 1,200 local devotees.',
        budget: 45000,
        actualSpend: 0,
        expectedAttendance: 1200,
        actualAttendance: 0,
        coordinator: 'Meera Gokhale',
        status: 'Upcoming',
        createdAt: '2026-12-03T10:00:00.000Z',
      },
      {
        id: 'evt-4',
        name: 'Morning Kakad Aarti (Daily Festival Schedule)',
        type: 'Aarti',
        date: '2027-09-04',
        startTime: '06:30',
        endTime: '07:15',
        venue: 'Main Mandap Sanctum',
        description: 'Daily auspicious morning Kakad Aarti with shehnai recital and panchamrit prasad.',
        budget: 8000,
        actualSpend: 0,
        expectedAttendance: 250,
        actualAttendance: 0,
        coordinator: 'Prashant Joshi',
        status: 'Upcoming',
        isDailyAarti: true,
        createdAt: '2026-12-04T09:00:00.000Z',
      },
      {
        id: 'evt-5',
        name: 'Evening Maha Aarti & Dhoop Deep',
        type: 'Aarti',
        date: '2027-09-04',
        startTime: '20:00',
        endTime: '20:45',
        venue: 'Main Mandap Sanctum',
        description: 'Grand community evening Maha Aarti with five-tier brass deepmala and traditional zanj-mridang.',
        budget: 15000,
        actualSpend: 0,
        expectedAttendance: 800,
        actualAttendance: 0,
        coordinator: 'Prashant Joshi',
        status: 'Upcoming',
        isDailyAarti: true,
        createdAt: '2026-12-04T09:10:00.000Z',
      },
      {
        id: 'evt-6',
        name: 'Bal Kalakar Rangoli & Shloka Competition',
        type: 'Competition',
        date: '2027-09-07',
        startTime: '15:30',
        endTime: '18:30',
        venue: 'Cultural Stage & Forecourt',
        description: 'Open neighborhood youth competition for eco-friendly rangoli art and Ganpati Atharvashirsha recitation.',
        budget: 25000,
        actualSpend: 0,
        expectedAttendance: 450,
        actualAttendance: 0,
        coordinator: 'Neha Patwardhan',
        status: 'Upcoming',
        createdAt: '2026-12-05T11:00:00.000Z',
      },
      {
        id: 'evt-7',
        name: 'Swar-Ganesh Classical Vocal & Tabla Sandhya',
        type: 'Cultural',
        date: '2027-09-09',
        startTime: '19:30',
        endTime: '22:00',
        venue: 'Main Cultural Stage',
        description: 'Devotional abhang and classical vocal concert by renowned Pune vocalists and youth percussionists.',
        budget: 42000,
        actualSpend: 0,
        expectedAttendance: 700,
        actualAttendance: 0,
        coordinator: 'Neha Patwardhan',
        status: 'Upcoming',
        createdAt: '2026-12-05T11:30:00.000Z',
      },
      {
        id: 'evt-8',
        name: 'Anant Chaturdashi Grand Visarjan Miravnuk',
        type: 'Procession',
        date: '2027-09-14',
        startTime: '10:00',
        endTime: '21:00',
        venue: 'Tilak Road to Eco-Visarjan Kund',
        description: 'Traditional Dhol-Tasha escort, floral palkhi, and eco-friendly immersion procession.',
        budget: 75000,
        actualSpend: 0,
        expectedAttendance: 2500,
        actualAttendance: 0,
        coordinator: 'Rajeshwar Kulkarni',
        status: 'Upcoming',
        createdAt: '2026-12-06T09:00:00.000Z',
      },
      {
        id: 'evt-9',
        name: '2026 Ganeshotsav Annadan & Blood Donation Camp',
        type: 'Prasad & Annadan',
        date: '2026-09-16',
        startTime: '09:00',
        endTime: '17:00',
        venue: 'Mandal Sabhamandap',
        description: 'Collected 148 blood units with Sassoon Hospital team and served Mahaprasad to 3,200 devotees.',
        budget: 65000,
        actualSpend: 68200,
        expectedAttendance: 3000,
        actualAttendance: 3250,
        coordinator: 'Meera Gokhale',
        status: 'Completed',
        createdAt: '2026-08-20T09:00:00.000Z',
      },
    ],
    inventory: [
      {
        id: 'inv-1',
        name: 'Five-Tier Heritage Brass Samai Lamps',
        category: 'Ritual & Pooja Items',
        quantity: 12,
        unit: 'units',
        minStock: 8,
        ownership: 'Owned',
        purchaseDate: '2019-08-15',
        cost: 54000,
        condition: 'Excellent',
        location: 'Main Store Room — Rack A1',
        notes: 'Polished annually before Ganeshotsav.',
        history: [
          {
            id: 'ih-1',
            date: '2026-09-25',
            action: 'Returned to Storage',
            quantityDelta: 0,
            note: 'All 12 lamps cleaned and wrapped in cotton cloth.',
            by: 'Aditya Sawant',
          },
        ],
        createdAt: '2026-01-10T10:00:00.000Z',
      },
      {
        id: 'inv-2',
        name: 'Warm White LED String Curtains (20m)',
        category: 'Lights & Electrical',
        quantity: 6,
        unit: 'sets',
        minStock: 10,
        ownership: 'Owned',
        purchaseDate: '2023-08-20',
        cost: 18000,
        condition: 'Good',
        location: 'Electrical Trunk B2',
        notes: '4 sets retired after 2026 rain; reorder needed before August.',
        history: [
          {
            id: 'ih-2',
            date: '2026-09-24',
            action: 'Stock Audit Adjustment',
            quantityDelta: -4,
            note: '4 damaged LED curtains removed after festival inspection.',
            by: 'Aditya Sawant',
          },
        ],
        createdAt: '2026-01-12T10:00:00.000Z',
      },
      {
        id: 'inv-3',
        name: 'JBL Dual 15-inch PA Speakers & Mixer',
        category: 'Sound Systems',
        quantity: 4,
        unit: 'units',
        minStock: 2,
        ownership: 'Rented',
        vendorOrOwner: 'Swaranad Audio & Lighting',
        purchaseDate: '2026-09-06',
        cost: 32000,
        condition: 'Excellent',
        location: 'Vendor Custody (Seasonal Contract)',
        notes: 'Pre-booked rate locked for 2027 festival.',
        history: [],
        createdAt: '2026-02-01T10:00:00.000Z',
      },
      {
        id: 'inv-4',
        name: 'Heavy Stainless Steel Annadan Handis (80L)',
        category: 'Utensils & Catering',
        quantity: 8,
        unit: 'vessels',
        minStock: 6,
        ownership: 'Owned',
        purchaseDate: '2021-08-10',
        cost: 36000,
        condition: 'Good',
        location: 'Kitchen Annex — Shelf C1',
        history: [],
        createdAt: '2026-02-05T10:00:00.000Z',
      },
      {
        id: 'inv-5',
        name: 'Saffron & Ivory Silk Mandap Drapes',
        category: 'Decoration Materials',
        quantity: 24,
        unit: 'panels',
        minStock: 20,
        ownership: 'Owned',
        purchaseDate: '2024-08-18',
        cost: 42000,
        condition: 'Excellent',
        location: 'Dry Storage Trunk D1',
        history: [],
        createdAt: '2026-02-08T10:00:00.000Z',
      },
      {
        id: 'inv-6',
        name: 'Traditional Brass Dhol & Tasha Set',
        category: 'Cultural & Instruments',
        quantity: 14,
        unit: 'drums',
        minStock: 10,
        ownership: 'Owned',
        purchaseDate: '2022-07-28',
        cost: 68000,
        condition: 'Needs Repair',
        location: 'Youth Practice Hall',
        notes: '3 dhol drumheads need re-tightening before Maghi Jayanti.',
        history: [],
        createdAt: '2026-02-11T10:00:00.000Z',
      },
      {
        id: 'inv-7',
        name: 'Biodegradable Areca Leaf Prasad Plates',
        category: 'Utensils & Catering',
        quantity: 450,
        unit: 'plates',
        minStock: 1000,
        ownership: 'Owned',
        purchaseDate: '2026-09-12',
        cost: 4500,
        condition: 'Excellent',
        location: 'Kitchen Annex — Dry Box',
        notes: 'Low stock for upcoming Maghi Ganesh Jayanti Mahaprasad.',
        history: [],
        createdAt: '2026-03-01T10:00:00.000Z',
      },
      {
        id: 'inv-8',
        name: 'Portable Folding Queue Barricades',
        category: 'Furniture & Crowd Control',
        quantity: 20,
        unit: 'frames',
        minStock: 15,
        ownership: 'Borrowed',
        vendorOrOwner: 'Sadashiv Peth Merchants Association',
        purchaseDate: '2026-09-05',
        cost: 0,
        condition: 'Good',
        location: 'Rear Courtyard Shed',
        notes: 'Shared community asset available during peak darshan days.',
        history: [],
        createdAt: '2026-03-04T10:00:00.000Z',
      },
    ],
    tasks: [
      {
        id: 'tsk-1',
        title: 'Finalize 2027 Eco-Mandap Theme Blueprint & Timber Quote',
        description: 'Compare 3 local artisan proposals for sustainable temple-inspired mandap arches and submit cost breakdown for AGM.',
        deadline: '2026-12-20',
        priority: 'Urgent',
        status: 'In Progress',
        assigneeIds: ['mem-5', 'mem-1'],
        category: 'Decoration & Mandap',
        updates: [
          {
            id: 'tu-1',
            date: '2026-12-06',
            author: 'Vikramaditya Bhosale',
            note: 'Received two quotes from Sahyadri and Kalpavriksha decorators; awaiting third quotation.',
          },
        ],
        createdBy: 'Rajeshwar Kulkarni',
        createdAt: '2026-11-28T09:00:00.000Z',
      },
      {
        id: 'tsk-2',
        title: 'Complete Annual Charity Commissioner Financial Filing',
        description: 'Compile audited 2026 donation receipts, approved expense vouchers, and bank reconciliation statements.',
        deadline: '2026-12-28',
        priority: 'High',
        status: 'In Progress',
        assigneeIds: ['mem-2', 'mem-3'],
        category: 'Finance & Audit',
        updates: [
          {
            id: 'tu-2',
            date: '2026-12-08',
            author: 'Sunita Deshmukh',
            note: 'Bank statement matched to rupee; CA review scheduled for Dec 18.',
          },
        ],
        createdBy: 'Sunita Deshmukh',
        createdAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'tsk-3',
        title: 'Replenish LED Curtain Lights & Areca Prasad Plates',
        description: 'Procure 6 replacement warm-white LED curtains and 2,000 biodegradable plates before Maghi Jayanti.',
        deadline: '2027-01-15',
        priority: 'Medium',
        status: 'Pending',
        assigneeIds: ['mem-7', 'mem-6'],
        category: 'Inventory & Procurement',
        updates: [],
        createdBy: 'Prashant Joshi',
        createdAt: '2026-12-03T11:30:00.000Z',
      },
      {
        id: 'tsk-4',
        title: 'Schedule Sankashti Chaturthi Priests & Aarti Roster',
        description: 'Confirm Guruji availability for Dec 27 Sankashti Abhishek and publish volunteer duty timings.',
        deadline: '2026-12-22',
        priority: 'High',
        status: 'Pending',
        assigneeIds: ['mem-3', 'mem-8'],
        category: 'Events & Rituals',
        updates: [],
        createdBy: 'Prashant Joshi',
        createdAt: '2026-12-05T15:00:00.000Z',
      },
      {
        id: 'tsk-5',
        title: 'Service 3 Brass Dhol Drums Before Maghi Practice',
        description: 'Send damaged drumheads to Kasba Peth percussion workshop and verify strap replacements.',
        deadline: '2027-01-10',
        priority: 'Low',
        status: 'Pending',
        assigneeIds: ['mem-7', 'mem-10'],
        category: 'Cultural & Music',
        updates: [],
        createdBy: 'Neha Patwardhan',
        createdAt: '2026-12-06T12:00:00.000Z',
      },
      {
        id: 'tsk-6',
        title: 'Archive 2026 High-Resolution Festival Photo Album',
        description: 'Upload curated Maha Aarti, Cultural Night, and Rangoli Procession photographs to the Mandal digital archive.',
        deadline: '2026-12-10',
        priority: 'Medium',
        status: 'Completed',
        assigneeIds: ['mem-10', 'mem-4'],
        category: 'Documentation',
        updates: [
          {
            id: 'tu-3',
            date: '2026-12-09',
            author: 'Rohan Marathe',
            note: 'Curated 2026 album uploaded and organized by event category.',
          },
        ],
        createdBy: 'Prashant Joshi',
        createdAt: '2026-11-25T10:00:00.000Z',
      },
    ],
    visitors: [
      {
        id: 'vis-1',
        date: '2026-09-09',
        dailyCount: 2450,
        vipName: 'Hon. Mayor & Ward Corporator',
        vipDesignation: 'Civic Dignitary',
        vipArrivalTime: '19:30',
        escortMember: 'Rajeshwar Kulkarni',
        specialArrangements: 'Saffron shawl felicitation and Sthapana Maha Aarti.',
        prasadDistributed: 2100,
        notes: 'Smooth queue movement; zero congestion reported.',
        createdAt: '2026-09-09T22:00:00.000Z',
      },
      {
        id: 'vis-2',
        date: '2026-09-12',
        dailyCount: 3180,
        vipName: 'Pt. Suresh Talwalkar',
        vipDesignation: 'Renowned Classical Percussionist',
        vipArrivalTime: '20:00',
        escortMember: 'Neha Patwardhan',
        specialArrangements: 'Dedicated seating near stage and shawl-shrifal honor.',
        prasadDistributed: 2800,
        notes: 'Evening concert drew record family attendance.',
        createdAt: '2026-09-12T22:15:00.000Z',
      },
      {
        id: 'vis-3',
        date: '2026-09-15',
        dailyCount: 4210,
        vipName: 'ACP Traffic Division (Central)',
        vipDesignation: 'Police Department',
        vipArrivalTime: '18:15',
        escortMember: 'Prashant Joshi',
        specialArrangements: 'Security walk-through and eco-visarjan route review.',
        prasadDistributed: 3600,
        notes: 'Appreciated CCTV coverage and volunteer discipline.',
        createdAt: '2026-09-15T22:30:00.000Z',
      },
      {
        id: 'vis-4',
        date: '2026-09-17',
        dailyCount: 3890,
        vipName: 'Dr. Madhuri Kanitkar',
        vipDesignation: 'Medical Camp Chief Guest',
        vipArrivalTime: '10:30',
        escortMember: 'Meera Gokhale',
        specialArrangements: 'Inauguration of community blood donation camp.',
        prasadDistributed: 3400,
        notes: '148 donors felicitated with certificates.',
        createdAt: '2026-09-17T21:00:00.000Z',
      },
      {
        id: 'vis-5',
        date: '2026-09-19',
        dailyCount: 5120,
        vipName: 'Senior Citizens Federation Delegation',
        vipDesignation: 'Community Guests (60 Elders)',
        vipArrivalTime: '11:00',
        escortMember: 'Shraddha Kulkarni',
        specialArrangements: 'Priority shaded seating, wheelchairs, and seated darshan.',
        prasadDistributed: 4600,
        notes: 'Anant Chaturdashi eve peak darshan.',
        createdAt: '2026-09-19T23:00:00.000Z',
      },
      {
        id: 'vis-6',
        date: '2026-12-10',
        dailyCount: 185,
        prasadDistributed: 180,
        notes: 'Monthly Chaturthi morning darshan and committee review.',
        createdAt: '2026-12-10T18:00:00.000Z',
      },
    ],
    volunteers: [
      {
        id: 'vol-1',
        name: 'Omkar Deshpande',
        phone: '+91 96570 11223',
        email: 'omkar.d@example.in',
        ageGroup: '18–25',
        skills: 'Crowd Management, First Aid',
        availability: 'Evening Maha Aarti (18:00–22:00)',
        assignedDuty: 'Main Darshan Queue Coordination',
        status: 'On Duty',
        joinedDate: '2024-08-20',
        createdAt: '2026-08-01T10:00:00.000Z',
      },
      {
        id: 'vol-2',
        name: 'Tanvi Limaye',
        phone: '+91 98230 77119',
        email: 'tanvi.limaye@example.in',
        ageGroup: '18–25',
        skills: 'Event Hosting, Rangoli, Social Media',
        availability: 'Afternoon & Evening',
        assignedDuty: 'Cultural Stage & Children Competitions',
        status: 'Active',
        joinedDate: '2023-08-25',
        createdAt: '2026-08-02T10:00:00.000Z',
      },
      {
        id: 'vol-3',
        name: 'Siddharth Pawar',
        phone: '+91 97648 90231',
        email: 'siddharth.p@example.in',
        ageGroup: '26–35',
        skills: 'Audio Engineering, Electrical Safety',
        availability: 'Full Day (Weekends)',
        assignedDuty: 'Mandap Audio & Lighting Desk',
        status: 'On Duty',
        joinedDate: '2022-08-14',
        createdAt: '2026-08-03T10:00:00.000Z',
      },
      {
        id: 'vol-4',
        name: 'Rutuja Bapat',
        phone: '+91 98502 44812',
        email: 'rutuja.bapat@example.in',
        ageGroup: '26–35',
        skills: 'Hospitality, Senior Citizen Care',
        availability: 'Morning Aarti (06:00–11:00)',
        assignedDuty: 'Senior Citizen Priority Darshan Desk',
        status: 'Active',
        joinedDate: '2025-08-10',
        createdAt: '2026-08-04T10:00:00.000Z',
      },
      {
        id: 'vol-5',
        name: 'Nikhil Kadam',
        phone: '+91 99224 31890',
        ageGroup: '18–25',
        skills: 'Dhol-Tasha, Heavy Logistics',
        availability: 'Night Security & Procession',
        assignedDuty: 'Mandap Night Watch & Palkhi Seva',
        status: 'Active',
        joinedDate: '2023-09-01',
        createdAt: '2026-08-05T10:00:00.000Z',
      },
      {
        id: 'vol-6',
        name: 'Ananya Shinde',
        phone: '+91 98810 66219',
        email: 'ananya.s@example.in',
        ageGroup: '18–25',
        skills: 'Accounting, Receipt Desk',
        availability: 'Evening Maha Aarti (18:00–22:00)',
        assignedDuty: 'Prasad Distribution & Donation Counter',
        status: 'Completed',
        joinedDate: '2024-09-02',
        createdAt: '2026-08-06T10:00:00.000Z',
      },
    ],
    gallery: [
      {
        id: 'gal-1',
        title: 'Twilight Floral Mandap Pavilion 2026',
        mediaType: 'photo',
        url: '/src/assets/images/hero_ganpati_mandap_1796965723137.jpg',
        year: 2026,
        eventName: 'Ganesh Chaturthi Sthapana',
        description: 'Our eco-friendly timber pavilion adorned with fresh marigold torans and warm brass lamps.',
        uploadedBy: 'Rohan Marathe',
        uploadedAt: '2026-09-10T18:30:00.000Z',
      },
      {
        id: 'gal-2',
        title: 'Evening Maha Aarti & Five-Tier Brass Deepmala',
        mediaType: 'photo',
        url: '/src/assets/images/gallery_aarti_ceremony_1796965722438.jpg',
        year: 2026,
        eventName: 'Evening Maha Aarti',
        description: 'Community devotees gathering for the 8 PM Maha Aarti with fresh hibiscus and brass oil lamps.',
        uploadedBy: 'Rohan Marathe',
        uploadedAt: '2026-09-13T21:15:00.000Z',
      },
      {
        id: 'gal-3',
        title: 'Swar-Ganesh Classical Percussion Stage',
        mediaType: 'photo',
        url: '/src/assets/images/gallery_cultural_stage_1796965723567.jpg',
        year: 2026,
        eventName: 'Swar-Ganesh Cultural Sandhya',
        description: 'Traditional brass dhol and tabla setup ahead of our classical devotional evening.',
        uploadedBy: 'Neha Patwardhan',
        uploadedAt: '2026-09-16T20:00:00.000Z',
      },
      {
        id: 'gal-4',
        title: 'Sadashiv Peth Rangoli & Procession Street',
        mediaType: 'photo',
        url: '/src/assets/images/gallery_visarjan_procession_1796965722120.jpg',
        year: 2025,
        eventName: 'Anant Chaturdashi Miravnuk',
        description: '40-foot community marigold rangoli welcoming devotees along Tilak Road.',
        uploadedBy: 'Rohan Marathe',
        uploadedAt: '2025-09-18T16:45:00.000Z',
      },
      {
        id: 'gal-5',
        title: 'Mandal Heritage Crest & Official Insignia',
        mediaType: 'photo',
        url: '/src/assets/images/ganpati_emblem_art_1796965721035.jpg',
        year: 2024,
        eventName: '40th Year Ruby Jubilee',
        description: 'Commemorative vermilion and gold Ganesha crest commissioned for our 40th anniversary.',
        uploadedBy: 'Rajeshwar Kulkarni',
        uploadedAt: '2024-09-05T11:00:00.000Z',
      },
    ],
    documents: [
      {
        id: 'doc-1',
        title: 'Pune Municipal Corporation Mandap NOC 2026',
        category: 'Permission / NOC',
        year: 2026,
        documentNo: 'PMC/ZONE-4/NOC/2026/1192',
        issuedBy: 'Pune Municipal Corporation',
        issueDate: '2026-08-22',
        expiryDate: '2026-09-25',
        fileName: 'PMC_Mandap_NOC_2026.pdf',
        notes: 'Approved dimensions 30ft x 22ft with 12ft clear emergency corridor.',
        uploadedBy: 'Prashant Joshi',
        createdAt: '2026-08-22T14:00:00.000Z',
      },
      {
        id: 'doc-2',
        title: 'Police Loudspeaker & Procession Route Clearance',
        category: 'Permission / NOC',
        year: 2026,
        documentNo: 'VISHRAMBAGH-PS/2026/0841',
        issuedBy: 'Pune City Police — Vishrambaug Division',
        issueDate: '2026-08-28',
        expiryDate: '2026-09-21',
        fileName: 'Police_Clearance_2026.pdf',
        notes: 'Acoustic limit 65 dB; permitted till 10 PM (12 AM on extended nights).',
        uploadedBy: 'Prashant Joshi',
        createdAt: '2026-08-28T16:00:00.000Z',
      },
      {
        id: 'doc-3',
        title: 'Public Trust Registration Certificate (80G)',
        category: 'Registration',
        year: 2024,
        documentNo: 'MH/PUNE/1984/04821',
        issuedBy: 'Office of the Charity Commissioner, Pune',
        issueDate: '1984-08-14',
        fileName: 'Mandal_Trust_Deed_80G.pdf',
        notes: 'Permanent public charitable trust registration renewed for 2024–2029.',
        uploadedBy: 'Rajeshwar Kulkarni',
        createdAt: '2024-06-15T10:00:00.000Z',
      },
      {
        id: 'doc-4',
        title: 'Public Liability & Festival Fire Insurance Policy',
        category: 'Insurance',
        year: 2026,
        documentNo: 'NIA-FEST-2026-77210',
        issuedBy: 'New India Assurance Co.',
        issueDate: '2026-09-01',
        expiryDate: '2026-09-25',
        fileName: 'Festival_Insurance_2026.pdf',
        notes: '₹25 Lakh public liability cover for devotees and volunteers.',
        uploadedBy: 'Sunita Deshmukh',
        createdAt: '2026-09-01T12:00:00.000Z',
      },
      {
        id: 'doc-5',
        title: 'Audited Balance Sheet & Receipt Register 2025',
        category: 'Financial Bill',
        year: 2025,
        documentNo: 'CA-AUD-2025-441',
        issuedBy: 'M/s Deshpande & Associates, Chartered Accountants',
        issueDate: '2025-11-18',
        fileName: 'Audited_Accounts_2025.pdf',
        notes: 'Clean audit report submitted to Charity Commissioner portal.',
        uploadedBy: 'Sunita Deshmukh',
        createdAt: '2025-11-18T11:30:00.000Z',
      },
    ],
    auditLogs: [
      {
        id: 'aud-1',
        timestamp: '2026-12-10T09:20:00.000Z',
        actorName: 'Prashant Joshi',
        actorRole: 'Secretary',
        action: 'CREATE',
        module: 'Donations',
        summary: 'Recorded donation RCP-2026-013 (₹11,001) from Suhasini & Ramesh Kale',
      },
      {
        id: 'aud-2',
        timestamp: '2026-12-09T14:20:00.000Z',
        actorName: 'Prashant Joshi',
        actorRole: 'Secretary',
        action: 'CREATE',
        module: 'Expenses',
        summary: 'Submitted expense "2027 Souvenir Calendar & Receipt Book Printing" (₹18,500) for approval',
      },
      {
        id: 'aud-3',
        timestamp: '2026-12-08T13:10:00.000Z',
        actorName: 'Sunita Deshmukh',
        actorRole: 'Treasurer',
        action: 'CREATE',
        module: 'Donations',
        summary: 'Recorded pending cheque donation RCP-2026-012 (₹50,000) from Gajanan Realty & Builders',
      },
      {
        id: 'aud-4',
        timestamp: '2026-11-28T11:40:00.000Z',
        actorName: 'Aditya Sawant',
        actorRole: 'Committee Member',
        action: 'CREATE',
        module: 'Expenses',
        summary: 'Submitted expense "Brass Samai Polishing & Storage Trunk Fabrication" (₹14,200)',
      },
    ],
    aiConversations: [],
    aiMessages: [],
  };
}

let cachedDb: MandalDatabase | null = null;

function ensureYearMigration(db: MandalDatabase): boolean {
  let dirty = false;

  if (!Array.isArray(db.festivalYears) || db.festivalYears.length === 0) {
    db.festivalYears = createDefaultFestivalYears();
    dirty = true;
  }

  if (!Array.isArray(db.aiConversations)) {
    db.aiConversations = [];
    dirty = true;
  }

  if (!Array.isArray(db.aiMessages)) {
    db.aiMessages = [];
    dirty = true;
  }

  if (
    db.settings &&
    db.settings.mandalName === 'Shree Siddhivinayak Sarvajanik Mandal'
  ) {
    db.settings.mandalName = 'Mangalmurti Ganeshotsav Mandal, Prakashnagar, Sangli';
    db.settings.tagline = 'Prakashnagar, Sangli · Devotion, Heritage & Community Seva';
    db.settings.registrationNumber = 'MH/SANGLI/PRK/04821';
    db.settings.address = 'Prakashnagar, Sangli, Maharashtra 416416';
    db.settings.contactEmail = 'office@mangalmurtimandal.org';
    db.settings.upiId = 'mangalmurtisangli@sbi';
    dirty = true;
  }

  for (const d of db.donations) {
    if (!d.festivalYear || !Number.isFinite(d.festivalYear)) {
      d.festivalYear = Number(d.date?.slice(0, 4)) || new Date().getFullYear();
      dirty = true;
    }
  }

  for (const e of db.expenses) {
    if (!e.festivalYear || !Number.isFinite(e.festivalYear)) {
      e.festivalYear = Number(e.date?.slice(0, 4)) || new Date().getFullYear();
      dirty = true;
    }
  }

  // If existing database had no pre-2026 historical donations yet, seed 2022–2025 once
  const hasPre2026Donations = db.donations.some((d) => d.festivalYear < 2026);
  if (!hasPre2026Donations) {
    const existingIds = new Set(db.donations.map((d) => d.id));
    for (const seed of createHistoricalSeedDonations()) {
      if (!existingIds.has(seed.id)) {
        db.donations.push(seed);
      }
    }
    const existingExpIds = new Set(db.expenses.map((e) => e.id));
    for (const seedExp of createHistoricalSeedExpenses()) {
      if (!existingExpIds.has(seedExp.id)) {
        db.expenses.push(seedExp);
      }
    }
    dirty = true;
  }

  // Ensure every year present in donations/expenses is registered in festivalYears
  const knownYears = new Set(db.festivalYears.map((y) => y.year));
  for (const d of db.donations) {
    if (!knownYears.has(d.festivalYear)) {
      db.festivalYears.push({
        year: d.festivalYear,
        useAutoCarryForward: true,
        createdAt: new Date().toISOString(),
      });
      knownYears.add(d.festivalYear);
      dirty = true;
    }
  }
  for (const e of db.expenses) {
    if (!knownYears.has(e.festivalYear)) {
      db.festivalYears.push({
        year: e.festivalYear,
        useAutoCarryForward: true,
        createdAt: new Date().toISOString(),
      });
      knownYears.add(e.festivalYear);
      dirty = true;
    }
  }
  const currentYear = new Date().getFullYear();
  if (!knownYears.has(currentYear)) {
    db.festivalYears.push({
      year: currentYear,
      useAutoCarryForward: true,
      notes: `Ganeshotsav ${currentYear} financial year`,
      createdAt: new Date().toISOString(),
    });
    knownYears.add(currentYear);
    dirty = true;
  }
  db.festivalYears.sort((a, b) => a.year - b.year);

  return dirty;
}

export function loadDatabase(): MandalDatabase {
  if (cachedDb) {
    const currentYear = new Date().getFullYear();
    if (!cachedDb.festivalYears.some((y) => y.year === currentYear)) {
      cachedDb.festivalYears.push({
        year: currentYear,
        useAutoCarryForward: true,
        notes: `Ganeshotsav ${currentYear} financial year`,
        createdAt: new Date().toISOString(),
      });
      cachedDb.festivalYears.sort((a, b) => a.year - b.year);
      saveDatabase(cachedDb);
    }
    return cachedDb;
  }
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as MandalDatabase;
      if (parsed && Array.isArray(parsed.members) && Array.isArray(parsed.donations)) {
        const migrated = ensureYearMigration(parsed);
        cachedDb = parsed;
        if (migrated) {
          saveDatabase(cachedDb);
        }
        return cachedDb;
      }
    }
  } catch (error) {
    console.error('Failed to read existing database, initializing fresh seed:', error);
  }

  cachedDb = createSeedDatabase();
  saveDatabase(cachedDb);
  return cachedDb;
}

function writeLocalDatabaseFile(db: MandalDatabase): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tempPath = `${DB_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tempPath, DB_FILE);
  } catch (err) {
    if (!IS_VERCEL) {
      throw err;
    }
    // On serverless containers, /tmp cache failure is non-fatal when Supabase is primary storage
    console.warn(
      'Non-fatal serverless tmp cache write skipped:',
      err instanceof Error ? err.message : 'Unknown error',
    );
  }
}

export async function initDatabaseStorage(): Promise<void> {
  const localDb = loadDatabase();
  if (!isSupabaseConfigured()) return;

  const remoteDb = await hydrateDatabaseFromSupabase(localDb);
  if (remoteDb) {
    const migrated = ensureYearMigration(remoteDb);
    cachedDb = remoteDb;
    writeLocalDatabaseFile(remoteDb);
    if (migrated) {
      queueSupabaseSync(remoteDb);
      await flushSupabaseSync();
    }
  }
}

export async function syncDatabaseBeforeRequest(): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const remoteDb = await fetchLatestDatabaseFromSupabase();
  if (remoteDb) {
    ensureYearMigration(remoteDb);
    cachedDb = remoteDb;
  }
}

export function hasPendingDatabaseWrites(): boolean {
  return hasPendingSupabaseSync();
}

export async function flushDatabaseStorage(): Promise<void> {
  await flushSupabaseSync();
}

export function saveDatabase(db: MandalDatabase): void {
  cachedDb = db;
  writeLocalDatabaseFile(db);
  queueSupabaseSync(db);
}

export function appendAuditLog(
  db: MandalDatabase,
  entry: Omit<AuditLog, 'id' | 'timestamp'>,
): void {
  db.auditLogs.unshift({
    id: `aud-${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (db.auditLogs.length > 500) {
    db.auditLogs = db.auditLogs.slice(0, 500);
  }
}

export function stripPasswordHash(user: StoredUser): AuthUser {
  const { passwordHash: _ignored, ...safeUser } = user;
  return safeUser;
}

export function generateNextMemberCode(members: Member[]): string {
  const year = new Date().getFullYear();
  let maxNum = members.length;
  for (const m of members) {
    const match = m.memberCode.match(/(\d+)$/);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `GM-${year}-${String(maxNum + 1).padStart(3, '0')}`;
}

export function generateNextReceiptNo(donations: Donation[], festivalYear?: number): string {
  const year = festivalYear || new Date().getFullYear();
  const shortYear = String(year).slice(-2);
  const yearDonations = donations.filter((d) => d.festivalYear === year);
  let maxNum = yearDonations.length;
  for (const d of yearDonations) {
    const match = d.receiptNo.match(/(\d+)$/);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `${shortYear}-${String(maxNum + 1).padStart(3, '0')}`;
}

export function nextId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}
