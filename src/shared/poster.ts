import { STUDENT_YEAR_LABELS } from './scoring.ts';
import type {
  EventParticipationType,
  PublicPosterPlacement,
  StudentYear,
} from './types.ts';

export interface PosterWinnerSource {
  position: 1 | 2 | 3;
  entryLabel: string | null;
  departmentName: string;
  members: Array<{
    fullName: string;
    year: StudentYear;
  }>;
}

const SHORT_POSITION_LABELS: Record<1 | 2 | 3, '1st' | '2nd' | '3rd'> = {
  1: '1st',
  2: '2nd',
  3: '3rd',
};

/**
 * Groups active winners in strict 1st -> 2nd -> 3rd order.
 * - Individual events format each winner as "{name}, {year}, {department}".
 * - Group events list only "{departmentName}".
 * - Multiple winners sharing the same position are grouped under that single spot.
 */
export function buildPosterPlacements(
  participationType: EventParticipationType,
  winners: PosterWinnerSource[],
): PublicPosterPlacement[] {
  const orderedPositions: Array<1 | 2 | 3> = [1, 2, 3];
  const placements: PublicPosterPlacement[] = [];

  for (const pos of orderedPositions) {
    const atPosition = winners.filter((w) => w.position === pos);
    if (atPosition.length === 0) continue;

    const entries: PublicPosterPlacement['entries'] = [];
    for (const w of atPosition) {
      if (participationType === 'group') {
        entries.push({
          departmentName: w.departmentName,
          members: [],
          displayText: w.departmentName,
        });
      } else {
        const memberDetails = w.members.map((m) => ({
          fullName: m.fullName,
          year: m.year,
          yearLabel: STUDENT_YEAR_LABELS[m.year] || m.year,
        }));
        const displayText =
          memberDetails.length > 0
            ? memberDetails
                .map((m) => `${m.fullName}, ${m.yearLabel}, ${w.departmentName}`)
                .join(' / ')
            : w.departmentName;
        entries.push({
          departmentName: w.departmentName,
          members: memberDetails,
          displayText,
        });
      }
    }

    placements.push({
      position: pos,
      positionLabel: SHORT_POSITION_LABELS[pos],
      entries,
    });
  }

  return placements;
}
