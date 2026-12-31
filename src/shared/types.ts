export type StudentYear = 'year_1' | 'year_2' | 'year_3' | 'pg_1' | 'pg_2';
export type StudentGender = 'male' | 'female' | 'other' | 'unspecified';
export type EventParticipationType = 'individual' | 'group';
export type EventStageType = 'onstage' | 'offstage';
export type EventStatus = 'scheduled' | 'ongoing' | 'delayed' | 'completed' | 'cancelled';
export type ResultRevisionStatus = 'draft' | 'published' | 'recalled' | 'superseded';
export type AnnouncementType = 'general' | 'delay' | 'rescheduled' | 'results' | 'important' | 'notice';
export type AnnouncementStatus = 'draft' | 'published' | 'archived';
export type AdminRole = 'super_admin' | 'admin' | 'results_manager' | 'schedule_manager';
export type LeaderboardFilter = 'overall' | 'sargapradipa' | 'kalapratibha' | 'kalathilakam';
export type RecallReasonCode =
  | 'incorrect_winner_information'
  | 'ineligible_participant'
  | 'wrong_event_or_category'
  | 'scoring_or_tabulation_error'
  | 'duplicate_entry_published'
  | 'administrative_review'
  | 'other';

export interface Department {
  id: string;
  code: string;
  name: string;
  displayOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Student {
  id: string;
  studentCode: string | null;
  fullName: string;
  departmentId: string;
  departmentName?: string;
  year: StudentYear;
  gender: StudentGender;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FestivalEvent {
  id: string;
  code: string | null;
  name: string;
  participationType: EventParticipationType;
  stageType: EventStageType;
  description: string | null;
  isActive: boolean;
  sourceType: 'manual' | 'json_import';
  externalSourceId: string | null;
  resultStatus?: 'none' | 'published' | 'withdrawn';
  createdAt: string;
  updatedAt: string;
}

export interface EventEntry {
  id: string;
  eventId: string;
  entryLabel: string | null;
  departmentId: string;
  departmentName?: string;
  members: Array<{
    studentId: string;
    fullName: string;
    year: StudentYear;
    gender: StudentGender;
    departmentId: string;
  }>;
  createdAt: string;
  createdBy: string | null;
}

export interface ResultWinner {
  id: string;
  revisionId: string;
  entryId: string;
  position: 1 | 2 | 3;
  entryLabel: string | null;
  departmentId: string;
  departmentName: string;
  members: Array<{
    studentId: string;
    fullName: string;
    year: StudentYear;
  }>;
  individualPoints: number;
  departmentPoints: number;
  recall?: {
    id: string;
    reasonCode: string;
    justification: string;
    recalledBy: string;
    recalledAt: string;
    restoredAt: string | null;
    restoredBy: string | null;
  } | null;
  createdAt: string;
}

export interface ResultRevision {
  id: string;
  eventId: string;
  revisionNumber: number;
  status: ResultRevisionStatus;
  notes: string | null;
  createdBy: string;
  publishedBy: string | null;
  publishedAt: string | null;
  recalledBy: string | null;
  recalledAt: string | null;
  recallReasonCode: string | null;
  recallJustification: string | null;
  supersedesRevisionId: string | null;
  winners: ResultWinner[];
  createdAt: string;
  updatedAt: string;
}

export interface DepartmentPenalty {
  id: string;
  departmentId: string;
  departmentName?: string;
  points: number;
  remarks: string;
  createdBy: string;
  createdAt: string;
  reversesPenaltyId: string | null;
  correctionReason: string | null;
  isReversed?: boolean;
}

export interface ScheduleItem {
  id: string;
  eventId: string | null;
  eventName?: string | null;
  stageType?: EventStageType | null;
  participationType?: EventParticipationType | null;
  externalSourceId: string | null;
  title: string;
  eventDate: string;
  startTime: string | null;
  endTime: string | null;
  venue: string | null;
  status: EventStatus;
  adminNote?: string | null;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  type: AnnouncementType;
  relatedEventId: string | null;
  relatedEventName?: string | null;
  priority: number;
  status: AnnouncementStatus;
  publishedAt: string | null;
  expiresAt: string | null;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PosterFieldConfig {
  x: number;
  y: number;
  maxWidth: number;
  fontFamily: string;
  fontSize: number;
  fontWeight?: string;
  lineHeight?: number;
  color: string;
  align: 'left' | 'center' | 'right';
}

export interface PosterLayoutConfig {
  canvas: {
    width: number;
    height: number;
  };
  fields: {
    festivalTitle: PosterFieldConfig;
    eventTitle: PosterFieldConfig;
    eventMeta: PosterFieldConfig;
    winnerNames: PosterFieldConfig;
    footerDate: PosterFieldConfig;
  };
}

export interface ResultTemplate {
  id: string;
  name: string;
  storageBucket: string;
  storagePath: string;
  assetUrl: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  imageWidth: number;
  imageHeight: number;
  layoutConfig: PosterLayoutConfig;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminProfile {
  userId: string;
  displayName: string;
  email?: string;
  role: AdminRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorUserId: string | null;
  actorName?: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  requestId: string | null;
  reason: string | null;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
  createdAt: string;
}

export interface DepartmentLeaderboardRow {
  rank: number;
  departmentId: string;
  code: string;
  departmentName: string;
  earnedPoints: number;
  penaltyPoints: number;
  finalPoints: number;
}

export interface IndividualLeaderboardRow {
  rank: number;
  studentId: string;
  fullName: string;
  departmentId: string;
  departmentName: string;
  year: StudentYear;
  gender: StudentGender;
  points: number;
}

export interface PublicStudentProfile {
  id: string;
  fullName: string;
  department: {
    id: string;
    name: string;
    code: string;
  };
  year: StudentYear;
  achievements: Array<{
    eventId: string;
    eventName: string;
    participationType: EventParticipationType;
    stageType: EventStageType;
    position: 1 | 2 | 3;
    individualPoints: number;
    entryLabel: string | null;
    departmentName: string;
    members: string[];
    publishedAt: string | null;
  }>;
  totalIndividualPoints: number;
}

export interface PublicPosterPlacement {
  position: 1 | 2 | 3;
  positionLabel: '1st' | '2nd' | '3rd';
  entries: Array<{
    departmentName: string;
    members: Array<{
      fullName: string;
      year: StudentYear;
      yearLabel: string;
    }>;
    displayText: string;
  }>;
}

export interface PublicPosterData {
  revisionId: string;
  eventId: string;
  eventName: string;
  participationType: EventParticipationType;
  stageType: EventStageType;
  publishedAt: string | null;
  winners: Array<{
    position: 1 | 2 | 3;
    entryLabel: string | null;
    departmentName: string;
    members: string[];
    memberDetails?: Array<{
      fullName: string;
      year: StudentYear;
      yearLabel: string;
    }>;
  }>;
  placements: PublicPosterPlacement[];
}

export interface PublicEventDetail {
  id: string;
  code: string | null;
  name: string;
  participationType: EventParticipationType;
  stageType: EventStageType;
  description: string | null;
  resultStatus: 'none' | 'published' | 'withdrawn';
  publishedResult: PublicPosterData | null;
  withdrawalNotice: string | null;
}

export interface FestivalMeta {
  festivalName: string;
  institutionName: string;
  editionLabel: string;
  storageMode: 'supabase' | 'preview';
  authMode: 'supabase' | 'preview_passcode' | 'preview_unclaimed';
  leaderboardFilters: Array<{
    key: LeaderboardFilter;
    label: string;
    description: string;
  }>;
  scoringRules: {
    individual: Record<1 | 2 | 3, { studentPoints: number; departmentPoints: number }>;
    group: Record<1 | 2 | 3, { memberPoints: number; departmentPoints: number }>;
  };
  years: Array<{ key: StudentYear; label: string }>;
  genders: Array<{ key: StudentGender; label: string }>;
  recallReasons: Array<{ key: RecallReasonCode; label: string }>;
}
