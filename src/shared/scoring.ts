import type {
  AnnouncementType,
  EventParticipationType,
  EventStatus,
  LeaderboardFilter,
  RecallReasonCode,
  StudentGender,
  StudentYear,
} from './types.ts';

/**
 * Single centralized scoring configuration (backend.md Section 4).
 * Never duplicate these constants in routes or frontend components.
 */
export const INDIVIDUAL_SCORING: Record<1 | 2 | 3, { studentPoints: number; departmentPoints: number }> = {
  1: { studentPoints: 5, departmentPoints: 5 },
  2: { studentPoints: 3, departmentPoints: 3 },
  3: { studentPoints: 1, departmentPoints: 1 },
};

export const GROUP_SCORING: Record<1 | 2 | 3, { memberPoints: number; departmentPoints: number }> = {
  1: { memberPoints: 5, departmentPoints: 10 },
  2: { memberPoints: 3, departmentPoints: 6 },
  3: { memberPoints: 1, departmentPoints: 2 },
};

export function getIndividualPoints(position: 1 | 2 | 3): number {
  return INDIVIDUAL_SCORING[position].studentPoints;
}

export function getDepartmentPoints(participationType: EventParticipationType, position: 1 | 2 | 3): number {
  return participationType === 'group'
    ? GROUP_SCORING[position].departmentPoints
    : INDIVIDUAL_SCORING[position].departmentPoints;
}

/**
 * Deterministic competition ranking (1, 1, 3) with stable secondary display sort by name.
 */
export function applyCompetitionRanking<T>(
  rows: T[],
  getPoints: (row: T) => number,
  getName: (row: T) => string,
): Array<T & { rank: number }> {
  const sorted = [...rows].sort((a, b) => {
    const diff = getPoints(b) - getPoints(a);
    if (diff !== 0) return diff;
    return getName(a).localeCompare(getName(b));
  });

  let previousPoints: number | null = null;
  let currentRank = 0;

  return sorted.map((row, index) => {
    const pts = getPoints(row);
    if (previousPoints === null || pts !== previousPoints) {
      currentRank = index + 1;
      previousPoints = pts;
    }
    return { ...row, rank: currentRank };
  });
}

/**
 * Spreadsheet formula injection protection (backend.md Section 5.3).
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const formulaPrefix = /^[=+\-@\t\r]/;
  const safe = formulaPrefix.test(raw) ? `'${raw}` : raw;
  const escaped = safe.replace(/"/g, '""');
  if (/[",\n\r]/.test(escaped)) {
    return `"${escaped}"`;
  }
  return escaped;
}

export const LEADERBOARD_FILTERS: Array<{
  key: LeaderboardFilter;
  label: string;
  description: string;
}> = [
  {
    key: 'overall',
    label: 'Overall',
    description: 'All published individual points across onstage and offstage events',
  },
  {
    key: 'sargapradipa',
    label: 'Sargapradipa',
    description: 'Offstage events, all genders',
  },
  {
    key: 'kalapratibha',
    label: 'Kalapratibha',
    description: 'Onstage events, male students',
  },
  {
    key: 'kalathilakam',
    label: 'Kalathilakam',
    description: 'Onstage events, female students',
  },
];

export const STUDENT_YEAR_LABELS: Record<StudentYear, string> = {
  year_1: 'Year 1',
  year_2: 'Year 2',
  year_3: 'Year 3',
  pg_1: 'PG 1',
  pg_2: 'PG 2',
};

export const STUDENT_GENDER_LABELS: Record<StudentGender, string> = {
  male: 'Male',
  female: 'Female',
  other: 'Other',
  unspecified: 'Unspecified',
};

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  scheduled: 'Scheduled',
  ongoing: 'Ongoing',
  delayed: 'Delayed',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const ANNOUNCEMENT_TYPE_LABELS: Record<AnnouncementType, string> = {
  general: 'General',
  delay: 'Delay Notice',
  rescheduled: 'Rescheduled',
  results: 'Results',
  important: 'Important',
  notice: 'Notice',
};

export const RECALL_REASONS: Array<{ key: RecallReasonCode; label: string }> = [
  { key: 'incorrect_winner_information', label: 'Incorrect winner information' },
  { key: 'ineligible_participant', label: 'Ineligible participant' },
  { key: 'wrong_event_or_category', label: 'Wrong event or category' },
  { key: 'scoring_or_tabulation_error', label: 'Scoring or tabulation error' },
  { key: 'duplicate_entry_published', label: 'Duplicate entry published' },
  { key: 'administrative_review', label: 'Administrative review' },
  { key: 'other', label: 'Other' },
];

export const POSITION_LABELS: Record<1 | 2 | 3, string> = {
  1: 'First Place',
  2: 'Second Place',
  3: 'Third Place',
};
