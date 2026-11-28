// The starting text for an alert about the selected incident or refuge.

import { capitalise, INCIDENT_TYPE_LABELS, type Incident, type Refuge } from '../api/types';

export const SMS_LIMIT = 320;   // matches the server: two SMS segments
export const CALL_LIMIT = 600;  // about 40 seconds of speech

export function messageAbout(subject: Incident | Refuge | null): string {
  if (!subject) return '';
  if ('severity' in subject) {
    const details = subject.description ? ` ${subject.description}` : '';
    return `${capitalise(subject.severity)}: ${subject.title} (${INCIDENT_TYPE_LABELS[subject.type]}).${details}`.slice(0, SMS_LIMIT);
  }
  const capacity = subject.capacity !== null ? `, capacity ${subject.capacity}` : '';
  return `Refuge ${subject.name} is ${subject.status}${capacity}.`;
}
