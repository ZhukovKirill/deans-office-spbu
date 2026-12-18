import { useSyncExternalStore } from 'react';
import { requestType } from './catalog';
import { validateRequest, type RequestRecord, type RequestSource } from './model';
export const requestExamples: RequestRecord[] = [
  { id: 'demo-request-1', number: '1001', title: 'Перевод на индивидуальный график', status: 'submitted', submittedAt: '2026-11-06T09:00:00Z', input: { kind: 'statement', reason: 'Участие в учебном проекте', start: '2026-11-10', end: '2026-11-20' } },
];
let records = [...requestExamples]; let owner: string | undefined;
const listeners = new Set<() => void>(); const emit = () => listeners.forEach(f => f());
export function resetRequestSession(key: string | undefined) { if (owner !== key) { owner = key; records = [...requestExamples]; emit(); } }
export const demoSource: RequestSource = { async load() { return records; }, async create(input) { if (Object.keys(validateRequest(input)).length) throw new Error('validation'); const number = 1001 + records.length; const record: RequestRecord = { id: `demo-created-${number}`, number: String(number), title: requestType(input.kind).title, status: 'submitted', submittedAt: new Date().toISOString(), input: { ...input, place: input.place?.trim(), reason: input.reason?.trim() } }; records = [record, ...records]; emit(); return record; } };
export function useRequestSummary() { return useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); } }, () => records[0]); }
