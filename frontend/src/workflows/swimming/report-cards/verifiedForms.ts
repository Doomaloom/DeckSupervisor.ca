import type { ReportCardForm } from '../../../lib/api/results/results';
import { reportCardMap, type ReportCardMap } from './reportCards';

const SWIMMING = '00000000-0000-0000-0000-000000005001';
const stable = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
    return JSON.stringify(value);
};
/** Return only the bundled, visually approved map when the server binds that exact map to this program/version. */
export function verifiedReportCardMap(programId: string, curriculumVersion: string, forms: ReportCardForm[], level: string): ReportCardMap | undefined {
    if (programId !== SWIMMING) throw new Error('Report card forms are not available for this program.');
    const local = reportCardMap(level);
    if (!local) return undefined;
    const candidates = forms.filter(form => form.form_version === 1 && form.pdf_ref === 'swimming-report-cards-v1' && form.curriculum_version === curriculumVersion);
    if (candidates.length !== 1) throw new Error('No compatible report card form is available for this curriculum.');
    const mappings = candidates[0].maps.filter(entry => entry.level.toLowerCase() === level.toLowerCase());
    if (mappings.length !== 1 || stable(mappings[0].map) !== stable(local)) throw new Error(`The report card form for ${level} is incompatible with this application.`);
    return local;
}
