// ─── One date format for tables and lists ───

import { formatDate, tr } from '../../../shared/i18n';

/** Short local date + 24 h time: "Oct 20 at 20:53". */
export function when(ms: number): string {
  const d = new Date(ms);
  const time = formatDate(d, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return tr('{day} at {time}', { day: formatDate(d, { month: 'short', day: 'numeric' }), time });
}
