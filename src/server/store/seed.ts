import { DEFAULT_POSTER_TEMPLATE_URL } from '../config.ts';
import type {
  AdminProfile,
  Announcement,
  AuditLogEntry,
  Department,
  DepartmentPenalty,
  FestivalEvent,
  ResultTemplate,
  ScheduleItem,
  Student,
} from '../../shared/types.ts';

export interface RawEventEntry {
  id: string;
  eventId: string;
  entryLabel: string | null;
  departmentId: string;
  memberStudentIds: string[];
  createdAt: string;
  createdBy: string | null;
}

export interface RawResultWinner {
  id: string;
  revisionId: string;
  entryId: string;
  position: 1 | 2 | 3;
  createdAt: string;
}

export interface RawWinnerRecall {
  id: string;
  winnerId: string;
  reasonCode: string;
  justification: string;
  recalledBy: string;
  recalledAt: string;
  restoredAt: string | null;
  restoredBy: string | null;
}

export interface RawResultRevision {
  id: string;
  eventId: string;
  revisionNumber: number;
  status: 'draft' | 'published' | 'recalled' | 'superseded';
  notes: string | null;
  createdBy: string;
  publishedBy: string | null;
  publishedAt: string | null;
  recalledBy: string | null;
  recalledAt: string | null;
  recallReasonCode: string | null;
  recallJustification: string | null;
  supersedesRevisionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PreviewDataState {
  departments: Department[];
  students: Student[];
  events: FestivalEvent[];
  entries: RawEventEntry[];
  revisions: RawResultRevision[];
  winners: RawResultWinner[];
  winnerRecalls: RawWinnerRecall[];
  penalties: DepartmentPenalty[];
  schedule: ScheduleItem[];
  announcements: Announcement[];
  templates: ResultTemplate[];
  admins: AdminProfile[];
  auditLogs: AuditLogEntry[];
  importJobs: Array<{
    id: string;
    importType: 'events' | 'schedule';
    fileName: string;
    status: 'validated' | 'completed' | 'failed';
    totalRows: number;
    insertedRows: number;
    updatedRows: number;
    skippedRows: number;
    createdBy: string;
    createdAt: string;
    completedAt: string | null;
  }>;
  idempotency: Record<string, { statusCode: number; body: unknown; createdAt: string }>;
}

const t = '2027-01-14T08:00:00.000Z';
const adminId = '00000000-0000-4000-8000-000000000001';

// Deterministic UUIDs for initial preview dataset
const D = {
  cs: '11111111-1111-4111-8111-111111111101',
  eng: '11111111-1111-4111-8111-111111111102',
  com: '11111111-1111-4111-8111-111111111103',
  eco: '11111111-1111-4111-8111-111111111104',
  mal: '11111111-1111-4111-8111-111111111105',
  phy: '11111111-1111-4111-8111-111111111106',
};

const S = {
  ananya: '22222222-2222-4222-8222-222222222201',
  arjun: '22222222-2222-4222-8222-222222222202',
  meera: '22222222-2222-4222-8222-222222222203',
  rahul: '22222222-2222-4222-8222-222222222204',
  fathima: '22222222-2222-4222-8222-222222222205',
  adithya: '22222222-2222-4222-8222-222222222206',
  nikhil: '22222222-2222-4222-8222-222222222207',
  diya: '22222222-2222-4222-8222-222222222208',
  vivek: '22222222-2222-4222-8222-222222222209',
  shreya: '22222222-2222-4222-8222-222222222210',
  farhan: '22222222-2222-4222-8222-222222222211',
  kavya: '22222222-2222-4222-8222-222222222212',
  rohan: '22222222-2222-4222-8222-222222222213',
  sneha: '22222222-2222-4222-8222-222222222214',
};

const E = {
  classicalDance: '33333333-3333-4333-8333-333333333301',
  groupDance: '33333333-3333-4333-8333-333333333302',
  lightMusic: '33333333-3333-4333-8333-333333333303',
  essayEng: '33333333-3333-4333-8333-333333333304',
  poetryMal: '33333333-3333-4333-8333-333333333305',
  waterColour: '33333333-3333-4333-8333-333333333306',
  generalQuiz: '33333333-3333-4333-8333-333333333307',
  oppana: '33333333-3333-4333-8333-333333333308',
};

export function createInitialPreviewState(): PreviewDataState {
  return {
    departments: [
      { id: D.cs, code: 'CS', name: 'Computer Science', displayOrder: 1, isActive: true, createdAt: t, updatedAt: t },
      { id: D.eng, code: 'ENG', name: 'English', displayOrder: 2, isActive: true, createdAt: t, updatedAt: t },
      { id: D.com, code: 'COM', name: 'Commerce', displayOrder: 3, isActive: true, createdAt: t, updatedAt: t },
      { id: D.eco, code: 'ECO', name: 'Economics', displayOrder: 4, isActive: true, createdAt: t, updatedAt: t },
      { id: D.mal, code: 'MAL', name: 'Malayalam', displayOrder: 5, isActive: true, createdAt: t, updatedAt: t },
      { id: D.phy, code: 'PHY', name: 'Physics', displayOrder: 6, isActive: true, createdAt: t, updatedAt: t },
    ],
    students: [
      { id: S.ananya, studentCode: 'MAMO-CS-2401', fullName: 'Ananya Nair', departmentId: D.cs, year: 'year_3', gender: 'female', isActive: true, createdAt: t, updatedAt: t },
      { id: S.arjun, studentCode: 'MAMO-CS-2402', fullName: 'Arjun Menon', departmentId: D.cs, year: 'year_2', gender: 'male', isActive: true, createdAt: t, updatedAt: t },
      { id: S.meera, studentCode: 'MAMO-ENG-2401', fullName: 'Meera Krishnan', departmentId: D.eng, year: 'year_3', gender: 'female', isActive: true, createdAt: t, updatedAt: t },
      { id: S.rahul, studentCode: 'MAMO-CS-2403', fullName: 'Rahul Dev', departmentId: D.cs, year: 'pg_1', gender: 'male', isActive: true, createdAt: t, updatedAt: t },
      { id: S.fathima, studentCode: 'MAMO-ENG-2402', fullName: 'Fathima Hanna', departmentId: D.eng, year: 'year_2', gender: 'female', isActive: true, createdAt: t, updatedAt: t },
      { id: S.adithya, studentCode: 'MAMO-COM-2401', fullName: 'Adithya Raj', departmentId: D.com, year: 'year_3', gender: 'male', isActive: true, createdAt: t, updatedAt: t },
      { id: S.nikhil, studentCode: 'MAMO-COM-2402', fullName: 'Nikhil Thomas', departmentId: D.com, year: 'year_2', gender: 'male', isActive: true, createdAt: t, updatedAt: t },
      { id: S.diya, studentCode: 'MAMO-ECO-2401', fullName: 'Diya Varma', departmentId: D.eco, year: 'year_1', gender: 'female', isActive: true, createdAt: t, updatedAt: t },
      { id: S.vivek, studentCode: 'MAMO-ECO-2402', fullName: 'Vivek Sundar', departmentId: D.eco, year: 'year_3', gender: 'male', isActive: true, createdAt: t, updatedAt: t },
      { id: S.shreya, studentCode: 'MAMO-MAL-2401', fullName: 'Shreya Babu', departmentId: D.mal, year: 'pg_2', gender: 'female', isActive: true, createdAt: t, updatedAt: t },
      { id: S.farhan, studentCode: 'MAMO-PHY-2401', fullName: 'Farhan Ali', departmentId: D.phy, year: 'year_2', gender: 'male', isActive: true, createdAt: t, updatedAt: t },
      { id: S.kavya, studentCode: 'MAMO-MAL-2402', fullName: 'Kavya Sreedhar', departmentId: D.mal, year: 'year_2', gender: 'female', isActive: true, createdAt: t, updatedAt: t },
      { id: S.rohan, studentCode: 'MAMO-ENG-2403', fullName: 'Rohan Kurian', departmentId: D.eng, year: 'year_1', gender: 'male', isActive: true, createdAt: t, updatedAt: t },
      { id: S.sneha, studentCode: 'MAMO-PHY-2402', fullName: 'Sneha Mohan', departmentId: D.phy, year: 'year_3', gender: 'female', isActive: true, createdAt: t, updatedAt: t },
    ],
    events: [
      { id: E.classicalDance, code: 'ON-CLS-DAN', name: 'Classical Dance (Solo)', participationType: 'individual', stageType: 'onstage', description: 'Traditional classical dance repertoire performed with live or recorded accompaniment.', isActive: true, sourceType: 'manual', externalSourceId: null, createdAt: t, updatedAt: t },
      { id: E.groupDance, code: 'ON-GRP-DAN', name: 'Group Dance', participationType: 'group', stageType: 'onstage', description: 'Synchronized choreographic ensemble representing a single academic department.', isActive: true, sourceType: 'manual', externalSourceId: null, createdAt: t, updatedAt: t },
      { id: E.lightMusic, code: 'ON-LIGHT-MUS', name: 'Light Music (Solo)', participationType: 'individual', stageType: 'onstage', description: 'Non-classical solo vocal composition judged on pitch, phrasing, and expression.', isActive: true, sourceType: 'manual', externalSourceId: null, createdAt: t, updatedAt: t },
      { id: E.essayEng, code: 'OFF-ESS-ENG', name: 'Essay Writing (English)', participationType: 'individual', stageType: 'offstage', description: 'Argumentative prose composition written on a prompt announced at the hall.', isActive: true, sourceType: 'json_import', externalSourceId: 'OFF-001', createdAt: t, updatedAt: t },
      { id: E.poetryMal, code: 'OFF-POE-MAL', name: 'Poetry Writing (Malayalam)', participationType: 'individual', stageType: 'offstage', description: 'Original Malayalam verse composition evaluated for diction, imagery, and form.', isActive: true, sourceType: 'json_import', externalSourceId: 'OFF-002', createdAt: t, updatedAt: t },
      { id: E.waterColour, code: 'OFF-WTR', name: 'Water Colour Painting', participationType: 'individual', stageType: 'offstage', description: 'Live water colour study executed within two hours on archival paper.', isActive: true, sourceType: 'json_import', externalSourceId: 'OFF-003', createdAt: t, updatedAt: t },
      { id: E.generalQuiz, code: 'OFF-QUIZ', name: 'General Quiz', participationType: 'group', stageType: 'offstage', description: 'Two-member department team competition across humanities, arts, and current affairs.', isActive: true, sourceType: 'json_import', externalSourceId: 'OFF-004', createdAt: t, updatedAt: t },
      { id: E.oppana, code: 'ON-OPPANA', name: 'Oppana', participationType: 'group', stageType: 'onstage', description: 'Traditional Mappila group performance blending rhythm, verse, and staging.', isActive: true, sourceType: 'manual', externalSourceId: null, createdAt: t, updatedAt: t },
    ],
    entries: [
      // Classical Dance (Individual Onstage)
      { id: '44444444-4444-4444-8444-444444444401', eventId: E.classicalDance, entryLabel: null, departmentId: D.cs, memberStudentIds: [S.ananya], createdAt: t, createdBy: adminId },
      { id: '44444444-4444-4444-8444-444444444402', eventId: E.classicalDance, entryLabel: null, departmentId: D.eng, memberStudentIds: [S.meera], createdAt: t, createdBy: adminId },
      { id: '44444444-4444-4444-8444-444444444403', eventId: E.classicalDance, entryLabel: null, departmentId: D.mal, memberStudentIds: [S.kavya], createdAt: t, createdBy: adminId },

      // Group Dance (Group Onstage — demonstrates MULTIPLE winners tied at 1st place!)
      { id: '44444444-4444-4444-8444-444444444404', eventId: E.groupDance, entryLabel: 'Group A · CS Ensemble', departmentId: D.cs, memberStudentIds: [S.ananya, S.arjun, S.rahul], createdAt: t, createdBy: adminId },
      { id: '44444444-4444-4444-8444-444444444405', eventId: E.groupDance, entryLabel: 'Group B · Commerce Collective', departmentId: D.com, memberStudentIds: [S.adithya, S.nikhil], createdAt: t, createdBy: adminId },
      { id: '44444444-4444-4444-8444-444444444406', eventId: E.groupDance, entryLabel: 'Group C · Economics Troupe', departmentId: D.eco, memberStudentIds: [S.diya, S.vivek], createdAt: t, createdBy: adminId },

      // Light Music (Individual Onstage — male winner showcased for Kalapratibha)
      { id: '44444444-4444-4444-8444-444444444407', eventId: E.lightMusic, entryLabel: null, departmentId: D.cs, memberStudentIds: [S.arjun], createdAt: t, createdBy: adminId },
      { id: '44444444-4444-4444-8444-444444444408', eventId: E.lightMusic, entryLabel: null, departmentId: D.phy, memberStudentIds: [S.farhan], createdAt: t, createdBy: adminId },
      { id: '44444444-4444-4444-8444-444444444409', eventId: E.lightMusic, entryLabel: null, departmentId: D.eng, memberStudentIds: [S.fathima], createdAt: t, createdBy: adminId },

      // Essay Writing English (Individual Offstage — Sargapradipa)
      { id: '44444444-4444-4444-8444-444444444410', eventId: E.essayEng, entryLabel: null, departmentId: D.eng, memberStudentIds: [S.meera], createdAt: t, createdBy: adminId },
      { id: '44444444-4444-4444-8444-444444444411', eventId: E.essayEng, entryLabel: null, departmentId: D.eng, memberStudentIds: [S.rohan], createdAt: t, createdBy: adminId },
      { id: '44444444-4444-4444-8444-444444444412', eventId: E.essayEng, entryLabel: null, departmentId: D.phy, memberStudentIds: [S.sneha], createdAt: t, createdBy: adminId },

      // Poetry Writing Malayalam (Individual Offstage)
      { id: '44444444-4444-4444-8444-444444444413', eventId: E.poetryMal, entryLabel: null, departmentId: D.mal, memberStudentIds: [S.shreya], createdAt: t, createdBy: adminId },
      { id: '44444444-4444-4444-8444-444444444414', eventId: E.poetryMal, entryLabel: null, departmentId: D.mal, memberStudentIds: [S.kavya], createdAt: t, createdBy: adminId },

      // General Quiz (Group Offstage)
      { id: '44444444-4444-4444-8444-444444444415', eventId: E.generalQuiz, entryLabel: 'Team Alpha · English', departmentId: D.eng, memberStudentIds: [S.fathima, S.rohan], createdAt: t, createdBy: adminId },
      { id: '44444444-4444-4444-8444-444444444416', eventId: E.generalQuiz, entryLabel: 'Team Beta · CS', departmentId: D.cs, memberStudentIds: [S.rahul, S.arjun], createdAt: t, createdBy: adminId },
    ],
    revisions: [
      { id: '55555555-5555-4555-8555-555555555501', eventId: E.classicalDance, revisionNumber: 1, status: 'published', notes: 'Verified by stage adjudication panel.', createdBy: adminId, publishedBy: adminId, publishedAt: '2027-01-14T11:45:00.000Z', recalledBy: null, recalledAt: null, recallReasonCode: null, recallJustification: null, supersedesRevisionId: null, createdAt: t, updatedAt: '2027-01-14T11:45:00.000Z' },
      { id: '55555555-5555-4555-8555-555555555502', eventId: E.groupDance, revisionNumber: 1, status: 'published', notes: 'Joint first place awarded to CS Ensemble and Commerce Collective.', createdBy: adminId, publishedBy: adminId, publishedAt: '2027-01-14T14:20:00.000Z', recalledBy: null, recalledAt: null, recallReasonCode: null, recallJustification: null, supersedesRevisionId: null, createdAt: t, updatedAt: '2027-01-14T14:20:00.000Z' },
      { id: '55555555-5555-4555-8555-555555555503', eventId: E.lightMusic, revisionNumber: 1, status: 'published', notes: 'Official score sheet signed.', createdBy: adminId, publishedBy: adminId, publishedAt: '2027-01-14T15:10:00.000Z', recalledBy: null, recalledAt: null, recallReasonCode: null, recallJustification: null, supersedesRevisionId: null, createdAt: t, updatedAt: '2027-01-14T15:10:00.000Z' },
      { id: '55555555-5555-4555-8555-555555555504', eventId: E.essayEng, revisionNumber: 1, status: 'published', notes: 'Blind evaluation completed.', createdBy: adminId, publishedBy: adminId, publishedAt: '2027-01-14T12:30:00.000Z', recalledBy: null, recalledAt: null, recallReasonCode: null, recallJustification: null, supersedesRevisionId: null, createdAt: t, updatedAt: '2027-01-14T12:30:00.000Z' },
      { id: '55555555-5555-4555-8555-555555555505', eventId: E.poetryMal, revisionNumber: 1, status: 'published', notes: 'Evaluated by Malayalam Literary Jury.', createdBy: adminId, publishedBy: adminId, publishedAt: '2027-01-14T13:15:00.000Z', recalledBy: null, recalledAt: null, recallReasonCode: null, recallJustification: null, supersedesRevisionId: null, createdAt: t, updatedAt: '2027-01-14T13:15:00.000Z' },
      { id: '55555555-5555-4555-8555-555555555506', eventId: E.generalQuiz, revisionNumber: 1, status: 'published', notes: 'Final round standings confirmed.', createdBy: adminId, publishedBy: adminId, publishedAt: '2027-01-14T16:00:00.000Z', recalledBy: null, recalledAt: null, recallReasonCode: null, recallJustification: null, supersedesRevisionId: null, createdAt: t, updatedAt: '2027-01-14T16:00:00.000Z' },
    ],
    winners: [
      // Classical Dance
      { id: '66666666-6666-4666-8666-666666666601', revisionId: '55555555-5555-4555-8555-555555555501', entryId: '44444444-4444-4444-8444-444444444401', position: 1, createdAt: t },
      { id: '66666666-6666-4666-8666-666666666602', revisionId: '55555555-5555-4555-8555-555555555501', entryId: '44444444-4444-4444-8444-444444444402', position: 2, createdAt: t },
      { id: '66666666-6666-4666-8666-666666666603', revisionId: '55555555-5555-4555-8555-555555555501', entryId: '44444444-4444-4444-8444-444444444403', position: 3, createdAt: t },

      // Group Dance (two groups tied at 1st place!)
      { id: '66666666-6666-4666-8666-666666666604', revisionId: '55555555-5555-4555-8555-555555555502', entryId: '44444444-4444-4444-8444-444444444404', position: 1, createdAt: t },
      { id: '66666666-6666-4666-8666-666666666605', revisionId: '55555555-5555-4555-8555-555555555502', entryId: '44444444-4444-4444-8444-444444444405', position: 1, createdAt: t },
      { id: '66666666-6666-4666-8666-666666666606', revisionId: '55555555-5555-4555-8555-555555555502', entryId: '44444444-4444-4444-8444-444444444406', position: 2, createdAt: t },

      // Light Music
      { id: '66666666-6666-4666-8666-666666666607', revisionId: '55555555-5555-4555-8555-555555555503', entryId: '44444444-4444-4444-8444-444444444407', position: 1, createdAt: t },
      { id: '66666666-6666-4666-8666-666666666608', revisionId: '55555555-5555-4555-8555-555555555503', entryId: '44444444-4444-4444-8444-444444444408', position: 2, createdAt: t },
      { id: '66666666-6666-4666-8666-666666666609', revisionId: '55555555-5555-4555-8555-555555555503', entryId: '44444444-4444-4444-8444-444444444409', position: 3, createdAt: t },

      // Essay Writing
      { id: '66666666-6666-4666-8666-666666666610', revisionId: '55555555-5555-4555-8555-555555555504', entryId: '44444444-4444-4444-8444-444444444410', position: 1, createdAt: t },
      { id: '66666666-6666-4666-8666-666666666611', revisionId: '55555555-5555-4555-8555-555555555504', entryId: '44444444-4444-4444-8444-444444444411', position: 2, createdAt: t },
      { id: '66666666-6666-4666-8666-666666666612', revisionId: '55555555-5555-4555-8555-555555555504', entryId: '44444444-4444-4444-8444-444444444412', position: 3, createdAt: t },

      // Poetry Writing
      { id: '66666666-6666-4666-8666-666666666613', revisionId: '55555555-5555-4555-8555-555555555505', entryId: '44444444-4444-4444-8444-444444444413', position: 1, createdAt: t },
      { id: '66666666-6666-4666-8666-666666666614', revisionId: '55555555-5555-4555-8555-555555555505', entryId: '44444444-4444-4444-8444-444444444414', position: 2, createdAt: t },

      // General Quiz
      { id: '66666666-6666-4666-8666-666666666615', revisionId: '55555555-5555-4555-8555-555555555506', entryId: '44444444-4444-4444-8444-444444444415', position: 1, createdAt: t },
      { id: '66666666-6666-4666-8666-666666666616', revisionId: '55555555-5555-4555-8555-555555555506', entryId: '44444444-4444-4444-8444-444444444416', position: 2, createdAt: t },
    ],
    winnerRecalls: [],
    penalties: [
      {
        id: '77777777-7777-4777-8777-777777777701',
        departmentId: D.cs,
        points: 2,
        remarks: 'Late stage clearance after Group Dance cue time.',
        createdBy: adminId,
        createdAt: '2027-01-14T14:40:00.000Z',
        reversesPenaltyId: null,
        correctionReason: null,
      },
    ],
    schedule: [
      { id: '88888888-8888-4888-8888-888888888801', eventId: E.classicalDance, externalSourceId: 'SCH-001', title: 'Classical Dance (Solo)', eventDate: '2027-01-14', startTime: '09:30', endTime: '11:30', venue: 'Main Auditorium', status: 'completed', adminNote: null, displayOrder: 1, createdAt: t, updatedAt: t },
      { id: '88888888-8888-4888-8888-888888888802', eventId: E.groupDance, externalSourceId: 'SCH-002', title: 'Group Dance', eventDate: '2027-01-14', startTime: '12:00', endTime: '14:00', venue: 'Main Auditorium', status: 'completed', adminNote: null, displayOrder: 2, createdAt: t, updatedAt: t },
      { id: '88888888-8888-4888-8888-888888888803', eventId: E.lightMusic, externalSourceId: 'SCH-003', title: 'Light Music (Solo)', eventDate: '2027-01-14', startTime: '14:30', endTime: '16:30', venue: 'Seminar Hall A', status: 'completed', adminNote: null, displayOrder: 3, createdAt: t, updatedAt: t },
      { id: '88888888-8888-4888-8888-888888888804', eventId: E.waterColour, externalSourceId: 'SCH-004', title: 'Water Colour Painting', eventDate: '2027-01-15', startTime: '09:30', endTime: '11:30', venue: 'Fine Arts Studio', status: 'ongoing', adminNote: null, displayOrder: 4, createdAt: t, updatedAt: t },
      { id: '88888888-8888-4888-8888-888888888805', eventId: E.oppana, externalSourceId: 'SCH-005', title: 'Oppana', eventDate: '2027-01-15', startTime: '13:30', endTime: '16:00', venue: 'Open Air Stage', status: 'delayed', adminNote: 'Pending sound check after rain shower.', displayOrder: 5, createdAt: t, updatedAt: t },
      { id: '88888888-8888-4888-8888-888888888806', eventId: null, externalSourceId: 'SCH-006', title: 'Valedictory & Championship Awards', eventDate: '2027-01-16', startTime: '16:00', endTime: '18:00', venue: 'Main Auditorium', status: 'scheduled', adminNote: null, displayOrder: 6, createdAt: t, updatedAt: t },
    ],
    announcements: [
      { id: '99999999-9999-4999-8999-999999999901', title: 'Group Dance Results Published — Joint First Place', body: 'Official results for Group Dance are now live. Computer Science Ensemble and Commerce Collective share first place, with each winning group awarded 10 department points and 5 individual points per member.', type: 'results', relatedEventId: E.groupDance, priority: 10, status: 'published', publishedAt: '2027-01-14T14:25:00.000Z', expiresAt: null, createdBy: adminId, createdAt: t, updatedAt: t },
      { id: '99999999-9999-4999-8999-999999999902', title: 'Oppana Stage Call Delayed by 30 Minutes', body: 'Due to extended acoustic checks at the Open Air Stage, participant reporting for Oppana is shifted by thirty minutes. Final revised call time will be confirmed on the live schedule.', type: 'delay', relatedEventId: E.oppana, priority: 20, status: 'published', publishedAt: '2027-01-15T08:00:00.000Z', expiresAt: null, createdBy: adminId, createdAt: t, updatedAt: t },
      { id: '99999999-9999-4999-8999-999999999903', title: 'Offstage Verification Desk Opens at 09:00', body: 'All participants entering Water Colour Painting must check in with valid college identity cards at the Fine Arts Studio desk prior to receiving archival drawing sheets.', type: 'notice', relatedEventId: E.waterColour, priority: 5, status: 'published', publishedAt: '2027-01-15T07:30:00.000Z', expiresAt: null, createdBy: adminId, createdAt: t, updatedAt: t },
    ],
    templates: [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        name: 'Official Archival Lapis & Bronze Template',
        storageBucket: 'result-templates',
        storagePath: 'official/mamo-archival-2027.jpg',
        assetUrl: DEFAULT_POSTER_TEMPLATE_URL,
        mimeType: 'image/jpeg',
        imageWidth: 1500,
        imageHeight: 2000,
        isActive: true,
        layoutConfig: {
          canvas: { width: 1500, height: 2000 },
          fields: {
            festivalTitle: {
              x: 750,
              y: 250,
              maxWidth: 1120,
              fontFamily: 'Cormorant Garamond, Georgia, serif',
              fontSize: 44,
              fontWeight: '600',
              color: '#92400E',
              align: 'center',
            },
            eventTitle: {
              x: 750,
              y: 430,
              maxWidth: 1120,
              fontFamily: 'Cormorant Garamond, Georgia, serif',
              fontSize: 82,
              fontWeight: '700',
              lineHeight: 1.15,
              color: '#1E3A8A',
              align: 'center',
            },
            eventMeta: {
              x: 750,
              y: 560,
              maxWidth: 1080,
              fontFamily: 'Plus Jakarta Sans, sans-serif',
              fontSize: 28,
              fontWeight: '500',
              color: '#57534E',
              align: 'center',
            },
            winnerNames: {
              x: 750,
              y: 720,
              maxWidth: 1080,
              fontFamily: 'Plus Jakarta Sans, sans-serif',
              fontSize: 38,
              fontWeight: '500',
              lineHeight: 1.45,
              color: '#1C1917',
              align: 'center',
            },
            footerDate: {
              x: 750,
              y: 1730,
              maxWidth: 1080,
              fontFamily: 'IBM Plex Mono, monospace',
              fontSize: 22,
              fontWeight: '400',
              color: '#78716C',
              align: 'center',
            },
          },
        },
        createdAt: t,
        updatedAt: t,
      },
    ],
    admins: [
      { userId: adminId, displayName: 'Festival Administrator', role: 'super_admin', isActive: true, createdAt: t, updatedAt: t },
    ],
    auditLogs: [
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
        actorUserId: adminId,
        actorName: 'Festival Administrator',
        action: 'result.publish',
        entityType: 'result_revision',
        entityId: '55555555-5555-4555-8555-555555555502',
        requestId: 'seed-001',
        reason: 'Published initial Group Dance revision with joint first place winners',
        beforeData: { status: 'draft' },
        afterData: { status: 'published', winnerCount: 3 },
        createdAt: '2027-01-14T14:20:00.000Z',
      },
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02',
        actorUserId: adminId,
        actorName: 'Festival Administrator',
        action: 'penalty.create',
        entityType: 'department_penalty',
        entityId: '77777777-7777-4777-8777-777777777701',
        requestId: 'seed-002',
        reason: 'Late stage clearance after Group Dance cue time.',
        beforeData: null,
        afterData: { departmentId: D.cs, points: 2 },
        createdAt: '2027-01-14T14:40:00.000Z',
      },
    ],
    importJobs: [],
    idempotency: {},
  };
}
